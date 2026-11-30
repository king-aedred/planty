import { convex } from './convex.js'
import { CONVEX_BACKEND_SECRET, MIN_READINGS_REQUIRED, N8N_WEBHOOK_URL } from '../config.js'
import { anyApi } from 'convex/server'
import {
    DEFAULT_THRESHOLDS,
    calculateMedian,
    getLightStateCustom,
    getMoistureStateCustom,
    getTemperatureStateCustom,
} from './analysis.js'


// Temperatur und Licht fehlen (undefined), wenn die Session keine gültigen Werte dafür hatte
// (Firmware v7 sendet null bei ausgefallenem Sensor). Die Feuchte ist immer vorhanden.
export type ProcessSessionSummary = {
    sensor_id: string
    session_id: string
    date: string
    moisture_median: number
    temperature_median?: number
    light_level_median?: number
    battery_voltage_median?: number | null
    moisture_state: 'critical' | 'warning' | 'ok'
    temperature_state?: 'cold' | 'ok' | 'hot'
    light_state?: 'dark' | 'ok' | 'bright'
    created_at: number
}

export type ProcessSessionResult =
    | { status: 'insufficient_data' }
    | { status: 'already_processed' }
    | { status: 'success'; summary: ProcessSessionSummary }

type Reading = {
    moisture: number
    temperature?: number
    light_level?: number
    battery_voltage?: number
}

const numbersOnly = (values: (number | undefined)[]): number[] =>
    values.filter((value): value is number => typeof value === 'number' && Number.isFinite(value))

type SessionLookup = {
    _id: string
    sensor_id: string
    date: string
}

type SessionSummaryLookup = {
    _id: string
    sensor_id: string
    session_id: string
    date: string
    moisture_median: number
    temperature_median?: number
    light_level_median?: number
    battery_voltage_median?: number | null
    moisture_state: 'critical' | 'warning' | 'ok'
    temperature_state?: 'cold' | 'ok' | 'hot'
    light_state?: 'dark' | 'ok' | 'bright'
    created_at: number
}

type PlantLookup = {
    _id: string
    name: string
    clerk_id: string | null
    device_id?: string | null
    consecutive_critical_days?: number | null
    character?: 'happy' | 'grumpy' | 'neutral' | null
}

type UserLookup = {
    telegram_chat_id?: string | null
    expo_push_token?: string | null
    contact_window_start?: number | null
    contact_window_end?: number | null
    max_notifications_per_day?: number | null
    notification_rules?: {
        ok: string[]
        warning: string[]
        critical: string[]
    } | null
}

type MessageState = 'ok' | 'warning' | 'critical'

type MessageType = 'plant_message' | 'system_message'

type PlantCharacter = 'happy' | 'grumpy' | 'neutral'

const getMessageState = (summary: ProcessSessionSummary): MessageState => {
    if (summary.moisture_state === 'critical') {
        return 'critical'
    }

    // Fehlende Dimension (kein Messwert) gilt als unauffällig: keine Warnung über Temperatur oder Licht.
    if (
        summary.moisture_state !== 'ok' ||
        (summary.temperature_state ?? 'ok') !== 'ok' ||
        (summary.light_state ?? 'ok') !== 'ok'
    ) {
        return 'warning'
    }

    return 'ok'
}

const updateCriticalState = async (summary: ProcessSessionSummary, plant: PlantLookup): Promise<number | null> => {
    const api = anyApi
    const deviceId = plant.device_id ?? summary.sensor_id

    if (summary.moisture_state === 'critical') {
        return (await convex.mutation(api.plants.incrementCriticalDays, {
            device_id: deviceId,
            date: summary.date,
            backend_secret: CONVEX_BACKEND_SECRET,
        })) as number
    }

    await convex.mutation(api.plants.resetCriticalDays, {
        device_id: deviceId,
        backend_secret: CONVEX_BACKEND_SECRET,
    })

    return null
}

const getPlantForSensor = async (summary: ProcessSessionSummary): Promise<PlantLookup | null> => {
    const api = anyApi
    const matchingPlants = (await convex.query(api.plants.getPlantsBySensorId, {
        sensor_id: summary.sensor_id,
        backend_secret: CONVEX_BACKEND_SECRET,
    })) as PlantLookup[]

    if (matchingPlants.length === 0) {
        console.warn('[processor] No plant found for sensor', summary.sensor_id)
        return null
    }

    if (matchingPlants.length > 1) {
        console.warn('[processor] Multiple plants found for sensor', summary.sensor_id, 'using first match')
    }

    return matchingPlants[0]
}

type N8nNotificationPayload = {
    clerk_id: string
    device_id: string
    plant_name: string
    type: MessageType
    state: MessageState
    message_id: string
    consecutive_critical_days: number | null
    character: PlantCharacter
    is_thank_you: boolean
    moisture_state: 'critical' | 'warning' | 'ok'
    temperature_state: 'cold' | 'ok' | 'hot'
    light_state: 'dark' | 'ok' | 'bright'
    notification_rules: {
        ok: string[]
        warning: string[]
        critical: string[]
    }
    telegram_chat_id: string | null
    expo_push_token: string | null
}

type NotificationOptions = {
    override_contact_window?: boolean
    is_thank_you?: boolean
}

// Volle Stunde in deutscher Ortszeit (0–23); das Kontaktfenster wird in der App so eingestellt.
const getCurrentLocalHour = (): number =>
    Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', hour: '2-digit', hourCycle: 'h23' }).format(new Date()))

const getPlantMessageWindowState = async (clerkId: string): Promise<UserLookup | null> => {
    const api = anyApi

    return (await convex.query(api.users.getUserByClerkIdForProcessor, {
        clerk_id: clerkId,
        backend_secret: CONVEX_BACKEND_SECRET,
    })) as UserLookup | null
}

const createInboxMessage = async (
    summary: ProcessSessionSummary,
    type: MessageType,
    options: NotificationOptions = {},
): Promise<N8nNotificationPayload | null> => {
    const api = anyApi
    const plant = await getPlantForSensor(summary)

    if (!plant) {
        return null
    }

    const criticalDays = await updateCriticalState(summary, plant)

    if (!plant.clerk_id) {
        console.warn('[processor] Plant has no clerk_id, skipping inbox message', summary.sensor_id)
        return null
    }

    const user = await getPlantMessageWindowState(plant.clerk_id)

    const messageState = getMessageState(summary)
    const plantCharacter: PlantCharacter = plant.character ?? 'neutral'

    if (messageState === 'critical' && criticalDays === null) {
        throw new Error('[processor] Missing critical day count for escalation payload')
    }

    // Mit Firmware v7 kommt pro Messzyklus eine Auswertung. Unauffällige Zyklen erzeugen keine Nachricht,
    // sonst verbraucht die erste "ok"-Meldung des Tages das Tageslimit und eine spätere Warnung fällt weg.
    if (type === 'plant_message' && messageState === 'ok' && !options.is_thank_you) {
        return null
    }

    const contactWindowStart = user?.contact_window_start
    const contactWindowEnd = user?.contact_window_end

    if (
        type === 'plant_message' &&
        !options.override_contact_window &&
        contactWindowStart !== undefined &&
        contactWindowStart !== null &&
        contactWindowEnd !== undefined &&
        contactWindowEnd !== null
    ) {
        const currentHour = getCurrentLocalHour()

        if (isOutsideContactWindow(currentHour, contactWindowStart, contactWindowEnd)) {
            console.log('[processor] Außerhalb Kontaktzeitfenster, externe Benachrichtigung übersprungen', {
                currentHour,
                contact_window_start: contactWindowStart,
                contact_window_end: contactWindowEnd,
            })

            return null
        }
    }

    if (type === 'plant_message' && !options.is_thank_you) {
        const notificationCount = (await convex.query(api.users.getNotificationCount, {
            clerk_id: plant.clerk_id,
            backend_secret: CONVEX_BACKEND_SECRET,
        })) as number
        const notificationLimit = user?.max_notifications_per_day ?? 1

        if (notificationCount >= notificationLimit) {
            console.log('[processor] Notification limit reached, skipping inbox message', {
                clerk_id: plant.clerk_id,
                notificationCount,
                notificationLimit,
            })

            return null
        }

        await convex.mutation(api.users.incrementNotificationCount, {
            clerk_id: plant.clerk_id,
            backend_secret: CONVEX_BACKEND_SECRET,
        })
    }

    const messageId = (await convex.mutation(api.messages.createMessage, {
        clerk_id: plant.clerk_id,
        device_id: summary.sensor_id,
        plant_name: plant.name,
        type,
        state: messageState,
        text: options.is_thank_you ? '🌱 Danke-Nachricht wird generiert...' : '🌱 Nachricht wird generiert...',
        backend_secret: CONVEX_BACKEND_SECRET,
    })) as string

    return {
        clerk_id: plant.clerk_id,
        device_id: summary.sensor_id,
        plant_name: plant.name,
        type,
        state: messageState,
        message_id: messageId,
        consecutive_critical_days: criticalDays,
        character: plantCharacter,
        is_thank_you: options.is_thank_you ?? false,
        moisture_state: summary.moisture_state,
        // Ohne Messwert 'ok', damit n8n nichts über diese Dimension schreibt.
        temperature_state: summary.temperature_state ?? 'ok',
        light_state: summary.light_state ?? 'ok',
        notification_rules: {
            ok: [],
            warning: [],
            critical: [],
        },
        telegram_chat_id: null,
        expo_push_token: null,
    }
}

const isOutsideContactWindow = (
    currentHour: number,
    contactWindowStart: number,
    contactWindowEnd: number,
): boolean => {
    if (contactWindowStart < contactWindowEnd) {
        return currentHour < contactWindowStart || currentHour >= contactWindowEnd
    }

    return currentHour < contactWindowStart && currentHour >= contactWindowEnd
}

export const sendSummaryNotifications = async (
    summary: ProcessSessionSummary,
    type: MessageType = 'plant_message',
    options: NotificationOptions = {},
): Promise<void> => {
    const notificationPayload = await createInboxMessage(summary, type, options)

    if (notificationPayload) {
        if (type === 'plant_message') {
            await notifyN8nIfNeeded(notificationPayload, options)
        }
    }
}

const notifyN8nIfNeeded = async (payload: N8nNotificationPayload, options: NotificationOptions = {}): Promise<void> => {
    const api = anyApi

    const user = (await convex.query(api.users.getUserByClerkIdForProcessor, {
        clerk_id: payload.clerk_id,
        backend_secret: CONVEX_BACKEND_SECRET,
    })) as UserLookup | null

    if (!user) {
        console.warn('[processor] User not found for notification payload', payload.clerk_id)
        return
    }

    try {
        const n8nPayload: N8nNotificationPayload = {
            ...payload,
            notification_rules: {
                ok: user.notification_rules?.ok ?? [],
                warning: user.notification_rules?.warning ?? [],
                critical: user.notification_rules?.critical ?? [],
            },
            telegram_chat_id: user.telegram_chat_id ?? null,
            expo_push_token: user.expo_push_token ?? null,
            is_thank_you: payload.is_thank_you,
        }

        console.log('[processor] n8n request start', {
            url: N8N_WEBHOOK_URL,
            payload: n8nPayload,
        })

        const response = await fetch(N8N_WEBHOOK_URL, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(n8nPayload),
        })

        const responseText = await response.text().catch(() => '')

        console.log('[processor] n8n request end', {
            url: N8N_WEBHOOK_URL,
            status: response.status,
            ok: response.ok,
            response: responseText,
        })

        if (!response.ok) {
            console.error('[processor] n8n webhook request failed', response.status, responseText)
        }
    } catch (error) {
        console.error('[processor] Failed to reach n8n webhook', error)
    }
}

export const processSessionIfReady = async (
    session_id: string,
    optionsOrForce: NotificationOptions | boolean = {},
    maybeForce = false,
): Promise<ProcessSessionResult> => {
    const force = typeof optionsOrForce === 'boolean' ? optionsOrForce : maybeForce
    console.log('[processor] processSessionIfReady called', { sessionId: session_id, force })
    const options = typeof optionsOrForce === 'boolean' ? {} : optionsOrForce
    const api = anyApi

    const session = (await convex.query(api.readings.getSessionById, {
        session_id,
        backend_secret: CONVEX_BACKEND_SECRET,
    })) as SessionLookup | null

    if (!session) {
        throw new Error(`[processor] Session not found: ${session_id}`)
    }

    const readings = (await convex.query(api.readings.getReadingsBySessionId, {
        session_id,
        backend_secret: CONVEX_BACKEND_SECRET,
    })) as Reading[]

    console.log('[processor] readings loaded', { count: readings.length })

    if (!force && readings.length < MIN_READINGS_REQUIRED) {
        return { status: 'insufficient_data' }
    }

    const existingSummary = (await convex.query(api.readings.getSummaryBySessionId, {
        session_id,
        backend_secret: CONVEX_BACKEND_SECRET,
    })) as SessionSummaryLookup | null

    if (existingSummary) {
        return { status: 'already_processed' }
    }

    const previousSummary = (await convex.query(api.readings.getLatestSessionSummary, {
        sensor_id: session.sensor_id,
        backend_secret: CONVEX_BACKEND_SECRET,
    })) as SessionSummaryLookup | null

    const moistureValues = readings.map((reading) => reading.moisture)
    const temperatureValues = numbersOnly(readings.map((reading) => reading.temperature))
    const lightValues = numbersOnly(readings.map((reading) => reading.light_level))
    const batteryVoltageValues = numbersOnly(readings.map((reading) => reading.battery_voltage))
    const plantThresholds = (await convex.query(api.plants.getPlantThresholds, {
        device_id: session.sensor_id,
        backend_secret: CONVEX_BACKEND_SECRET,
    })) as {
        moisture_critical: number
        moisture_warning: number
        temperature_min: number
        temperature_max: number
        light_min: number
        light_max: number
    }

    const moistureMedian = calculateMedian(moistureValues)
    // calculateMedian wirft bei leeren Arrays: Dimensionen ohne Werte werden übersprungen.
    const temperatureMedian = temperatureValues.length > 0 ? calculateMedian(temperatureValues) : undefined
    const lightMedian = lightValues.length > 0 ? calculateMedian(lightValues) : undefined
    const batteryVoltageMedian = batteryVoltageValues.length > 0 ? calculateMedian(batteryVoltageValues) : null

    console.log('[processor] medians calculated', {
        moisture_median: moistureMedian,
        temperature_median: temperatureMedian,
        light_level_median: lightMedian,
    })

    const summary: ProcessSessionSummary = {
        sensor_id: session.sensor_id,
        session_id,
        date: session.date,
        moisture_median: moistureMedian,
        temperature_median: temperatureMedian,
        light_level_median: lightMedian,
        battery_voltage_median: batteryVoltageMedian,
        moisture_state: getMoistureStateCustom(
            moistureMedian,
            plantThresholds.moisture_critical ?? DEFAULT_THRESHOLDS.moisture_critical,
            plantThresholds.moisture_warning ?? DEFAULT_THRESHOLDS.moisture_warning,
        ),
        temperature_state:
            temperatureMedian === undefined
                ? undefined
                : getTemperatureStateCustom(
                      temperatureMedian,
                      plantThresholds.temperature_min ?? DEFAULT_THRESHOLDS.temperature_min,
                      plantThresholds.temperature_max ?? DEFAULT_THRESHOLDS.temperature_max,
                  ),
        light_state:
            lightMedian === undefined
                ? undefined
                : getLightStateCustom(
                      lightMedian,
                      plantThresholds.light_min ?? DEFAULT_THRESHOLDS.light_min,
                      plantThresholds.light_max ?? DEFAULT_THRESHOLDS.light_max,
                  ),
        created_at: Date.now(),
    }

    const { created_at, battery_voltage_median, ...summaryPayload } = summary

    const shouldSendThankYou = Boolean(
        previousSummary && moistureMedian > previousSummary.moisture_median + 15,
    )

    // undefined-Felder weglassen (fehlende Dimensionen werden nicht gespeichert).
    await convex.mutation(api.readings.createSessionSummary, {
        ...Object.fromEntries(Object.entries(summaryPayload).filter(([, value]) => value !== undefined)),
        ...(battery_voltage_median === null ? {} : { battery_voltage_median }),
        backend_secret: CONVEX_BACKEND_SECRET,
    })
    await convex.mutation((api as any).sensors.setSensorStatus, {
        device_id: session.sensor_id,
        status: 'active',
        backend_secret: CONVEX_BACKEND_SECRET,
    })
    await sendSummaryNotifications(summary, 'plant_message', {
        ...options,
        is_thank_you: shouldSendThankYou,
    })

    await convex.mutation(api.readings.deleteReadingsBySessionId, {
        session_id,
        backend_secret: CONVEX_BACKEND_SECRET,
    })
    await convex.mutation(api.readings.markSessionProcessed, {
        session_id,
        backend_secret: CONVEX_BACKEND_SECRET,
    })

    return { status: 'success', summary }
}