// Animation zur Testprobe: Platine fährt von unten in die Führung bis zum Anschlag (rail_test_anim.glb).
// Aufruf: node animate_rail.mjs (braucht @gltf-transform/core)
import { NodeIO } from '@gltf-transform/core'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const dir = path.dirname(fileURLToPath(import.meta.url))
const io = new NodeIO()
const doc = await io.read(path.join(dir, 'rail_test.glb'))
const root = doc.getRoot()
const buffer = root.listBuffers()[0]
const travel = root.listScenes()[0].listChildren()[0].getExtras().travel
const pcb = root.listNodes().find((n) => n.getName() === 'Platine')
// 0–1 s warten, 1–5 s einschieben, die letzten 15 mm langsamer (Stufen und Anschlag), 7–9 s halten
const keys = [[0, -travel], [1, -travel], [4, -15], [6.5, 0], [9, 0]]
const input = doc.createAccessor().setType('SCALAR').setArray(new Float32Array(keys.map(([t]) => t))).setBuffer(buffer)
const output = doc.createAccessor().setType('VEC3').setArray(new Float32Array(keys.flatMap(([, z]) => [0, 0, z]))).setBuffer(buffer)
const sampler = doc.createAnimationSampler().setInput(input).setOutput(output).setInterpolation('LINEAR')
doc.createAnimation('Einschieben').addSampler(sampler).addChannel(doc.createAnimationChannel().setTargetNode(pcb).setTargetPath('translation').setSampler(sampler))
pcb.setTranslation([0, 0, -travel])
for (const prim of root.listNodes().find((n) => n.getName() === 'Testprobe').getMesh().listPrimitives()) {
  const m = prim.getMaterial()
  const c = m.getBaseColorFactor()
  m.setBaseColorFactor([c[0], c[1], c[2], 0.4]).setAlphaMode('BLEND').setDoubleSided(true)
}
await io.write(path.join(dir, 'rail_test_anim.glb'), doc)
console.log('geschrieben: rail_test_anim.glb (9 s, Endframe 216 bei 24 fps)')
