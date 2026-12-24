// The groups of the layer manager, in its order. Group ids are the federation's; `context` is ours, for pictures that
// come from the network and have no layer record.

const group = (id, subgroups = []) => ({
  id,
  titleKey: `group.${id}`,
  subgroups: subgroups.map((name) => ({ id: name, titleKey: `subgroup.${name}` })),
})

export const LAYER_GROUPS = [
  group('administrative'),
  group('hydrography', ['surface_water', 'groundwater']),
  group('water_assets', ['asset_file', 'inventory']),
  group('power_assets'),
  group('operations'),
  group('hydromet', ['observations']),
  group('ecology'),
  group('context', ['nws', 'terrain']),
]
