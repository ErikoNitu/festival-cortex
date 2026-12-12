// A small spaceship to fly over the 3D venue (Venue3D, the rocket button): W/S thrust, A/D turn,
// Space/C up and down, Shift for turbo. The camera chases it; the orbit controls rest meanwhile.
import * as THREE from 'three'

export const SHIP_KEYS = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'KeyC', 'ShiftLeft', 'ShiftRight', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']

const SPEED = 90 // m/s at full thrust
const TURBO = 3
const TURN = 1.7 // rad/s
const CLIMB = 45 // m/s
const LEN = 14 // the ship's length in metres: about a bus, visible over the crowd

export interface Ship {
  readonly group: THREE.Group
  /** place it above a point, facing the camera's way, and reset its speed */
  launch(at: THREE.Vector3, heading: number): void
  step(dt: number, keys: Set<string>, bounds: { cx: number; cz: number; r: number; floor: number }): void
  /** the chase camera: behind and above, eased */
  chase(camera: THREE.PerspectiveCamera, target: THREE.Vector3, dt: number, snap?: boolean): void
  dispose(): void
}

export function createShip(): Ship {
  const group = new THREE.Group()
  const owned: { dispose(): void }[] = []
  const mat = (p: THREE.MeshStandardMaterialParameters) => {
    const m = new THREE.MeshStandardMaterial({ roughness: 0.45, metalness: 0.6, ...p })
    owned.push(m)
    return m
  }
  const geo = <T extends THREE.BufferGeometry>(g: T) => (owned.push(g), g)

  const hull = mat({ color: '#d9dcd9' })
  const dark = mat({ color: '#2a2d2a', metalness: 0.3 })
  const glass = mat({ color: '#0b1a0b', emissive: '#00ff00', emissiveIntensity: 0.35, roughness: 0.1 })
  const glow = mat({ color: '#00ff00', emissive: '#00ff00', emissiveIntensity: 2.2 })

  // built along +z (nose forward), then scaled to LEN
  const body = new THREE.Group()
  const fuselage = new THREE.Mesh(geo(new THREE.CylinderGeometry(0.55, 0.8, 4.2, 12)), hull)
  fuselage.rotation.x = Math.PI / 2
  const nose = new THREE.Mesh(geo(new THREE.ConeGeometry(0.55, 2.2, 12)), hull)
  nose.rotation.x = Math.PI / 2
  nose.position.z = 3.2
  const cockpit = new THREE.Mesh(geo(new THREE.SphereGeometry(0.5, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2)), glass)
  cockpit.scale.set(0.9, 0.8, 1.6)
  cockpit.position.set(0, 0.45, 1.3)

  // swept wings: a flat triangle each side, with a dark stripe
  const wingShape = new THREE.Shape([new THREE.Vector2(0, 1.4), new THREE.Vector2(3.2, -1.2), new THREE.Vector2(3.2, -1.9), new THREE.Vector2(0, -1.6)])
  const wingGeo = geo(new THREE.ExtrudeGeometry(wingShape, { depth: 0.14, bevelEnabled: false }))
  for (const side of [1, -1]) {
    const w = new THREE.Mesh(wingGeo, hull)
    w.rotation.x = -Math.PI / 2
    w.scale.x = side
    w.position.set(0, -0.1, -0.6)
    const tip = new THREE.Mesh(geo(new THREE.BoxGeometry(0.18, 0.7, 1.4)), dark)
    tip.position.set(side * 3.2, 0.2, -1.5)
    const light = new THREE.Mesh(geo(new THREE.SphereGeometry(0.14, 8, 6)), glow)
    light.position.set(side * 3.25, 0.58, -1.1)
    body.add(w, tip, light)
  }
  const fin = new THREE.Mesh(geo(new THREE.BoxGeometry(0.14, 1.3, 1.5)), dark)
  fin.position.set(0, 0.85, -1.6)

  // two engines with a green flame that grows with thrust
  const flames: THREE.Mesh[] = []
  for (const side of [1, -1]) {
    const pod = new THREE.Mesh(geo(new THREE.CylinderGeometry(0.38, 0.45, 1.6, 10)), dark)
    pod.rotation.x = Math.PI / 2
    pod.position.set(side * 0.95, -0.15, -1.9)
    const flame = new THREE.Mesh(geo(new THREE.ConeGeometry(0.32, 1.6, 10)), glow)
    flame.rotation.x = -Math.PI / 2
    flame.position.set(side * 0.95, -0.15, -3.1)
    flames.push(flame)
    body.add(pod, flame)
  }
  const engineLight = new THREE.PointLight('#00ff00', 0, 60, 1.6)
  engineLight.position.set(0, 0, -3.5)
  body.add(fuselage, nose, cockpit, fin, engineLight)
  body.scale.setScalar(LEN / 6.5)
  body.traverse((o) => {
    if (o instanceof THREE.Mesh) o.castShadow = true
  })
  group.add(body)
  group.visible = false

  let heading = 0 // radians; 0 = facing +z
  let speed = 0
  let bank = 0
  let pitch = 0
  let t = 0
  const fwd = new THREE.Vector3()
  const want = new THREE.Vector3()
  const look = new THREE.Vector3()

  return {
    group,
    launch(at, h) {
      heading = h
      speed = 0
      bank = 0
      group.position.copy(at)
      group.rotation.set(0, heading, 0)
    },
    step(dt, keys, b) {
      t += dt
      const on = (...k: string[]) => k.some((x) => keys.has(x))
      const turbo = on('ShiftLeft', 'ShiftRight') ? TURBO : 1
      const thrust = (on('KeyW', 'ArrowUp') ? 1 : 0) - (on('KeyS', 'ArrowDown') ? 0.6 : 0)
      const turn = (on('KeyA', 'ArrowLeft') ? 1 : 0) - (on('KeyD', 'ArrowRight') ? 1 : 0)
      const climb = (on('Space') ? 1 : 0) - (on('KeyC') ? 1 : 0)

      // speed eases toward the throttle; it glides to a stop without one
      speed += (thrust * SPEED * turbo - speed) * (1 - Math.exp(-dt * (thrust ? 1.6 : 1.1)))
      heading += turn * TURN * dt * (0.6 + 0.4 * Math.min(1, Math.abs(speed) / SPEED))
      fwd.set(Math.sin(heading), 0, Math.cos(heading))
      group.position.addScaledVector(fwd, speed * dt)
      group.position.y += climb * CLIMB * turbo * dt

      // stay over the map: a soft wall at the edge, a floor above the roofs
      const dx = group.position.x - b.cx
      const dz = group.position.z - b.cz
      const d = Math.hypot(dx, dz)
      if (d > b.r) group.position.set(b.cx + (dx / d) * b.r, group.position.y, b.cz + (dz / d) * b.r)
      group.position.y = THREE.MathUtils.clamp(group.position.y, b.floor, b.floor + 900)

      // lean into turns, nose up when climbing, a slow hover bob
      bank += (turn * 0.5 * Math.min(1, 0.3 + Math.abs(speed) / SPEED) - bank) * (1 - Math.exp(-dt * 5))
      pitch += (-climb * 0.25 - pitch) * (1 - Math.exp(-dt * 4))
      group.rotation.set(0, heading, 0)
      body.rotation.set(pitch, 0, -bank)
      body.position.y = Math.sin(t * 2.2) * 0.35

      const power = Math.min(1.6, Math.abs(speed) / SPEED)
      for (const f of flames) f.scale.set(1, 0.35 + power * (0.8 + Math.sin(t * 40 + f.id) * 0.12), 1)
      engineLight.intensity = 40 + power * 160
    },
    chase(camera, target, dt, snap = false) {
      fwd.set(Math.sin(heading), 0, Math.cos(heading))
      const back = 46 + Math.min(1, Math.abs(speed) / SPEED) * 18 // further back at speed
      want.copy(group.position).addScaledVector(fwd, -back)
      want.y += 18
      look.copy(group.position).addScaledVector(fwd, 30)
      const k = snap ? 1 : 1 - Math.exp(-dt * 4)
      camera.position.lerp(want, k)
      target.lerp(look, k)
      camera.lookAt(target)
    },
    dispose() {
      group.removeFromParent()
      for (const o of owned) o.dispose()
    },
  }
}
