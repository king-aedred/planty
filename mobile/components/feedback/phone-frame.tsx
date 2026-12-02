// Handyrahmen gibt es nur in der Web-Vorschau (phone-frame.web.tsx). In der App immer normal.
export type PreviewFrameMode = 'pending' | 'frame' | 'app'

export function usePreviewFrameMode(): PreviewFrameMode {
  return 'app'
}

export function PhoneFrame() {
  return null
}
