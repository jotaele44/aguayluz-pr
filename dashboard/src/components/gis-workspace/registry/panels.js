// The panels of the rail, in its order. `dock` is where a panel opens until a person moves it.
import {
  Bookmark, CalendarRange, ChartColumn, Database, Info, Layers, ListFilter, Ruler,
} from 'lucide-react'

export const DOCKS = ['left', 'right', 'bottom']

const panel = (id, icon, dock) => ({ id, titleKey: `panel.${id}`, icon, dock })

export const PANELS = [
  panel('layers', Layers, 'left'),
  panel('filters', ListFilter, 'left'),
  panel('tools', Ruler, 'left'),
  panel('analytics', ChartColumn, 'right'),
  panel('timeline', CalendarRange, 'bottom'),
  panel('inspector', Info, 'right'),
  panel('sources', Database, 'right'),
  panel('views', Bookmark, 'left'),
]
