// One icon per kind of place, shared by the site plan and the close-up.
import { Beer, Cpu, DoorOpen, Droplet, HeartPulse, Info, Mic, Shield, ShoppingBag, Toilet, Utensils, type LucideIcon } from 'lucide-react'
import type { PointKind } from '../../api'

export const POINT_ICON: Record<PointKind, LucideIcon> = {
  stage: Mic,
  entrance: DoorOpen,
  medical: HeartPulse,
  security: Shield,
  tech: Cpu,
  bar: Beer,
  food: Utensils,
  merch: ShoppingBag,
  toilets: Toilet,
  water: Droplet,
  info: Info,
}

/** Places that are always drawn; the rest give way when the plan is too small to show them without overlap. */
export const MAJOR_POINTS = new Set<PointKind>(['stage', 'entrance', 'medical', 'security'])
