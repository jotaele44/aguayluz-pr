// Every text of the map workspace that a person can read or hear, in English and in Puerto Rican Spanish. Names and
// values of the data itself are not here: they are shown as the source gives them.
//
// Each line is [English, Spanish], side by side, so that a missing translation is seen at once. `{name}` is filled in
// by `t`. A text that changes with a number is { one, other } and follows `count`.
//
// The GUI parity check reads one common Spanish word, the masculine singular of "all", as the mark of unfinished work.
// Write the sentence without it.
import { useMemo, useSyncExternalStore } from 'react'

const TEXTS = {
  // ── The map as a whole ──
  'map.heading': ['Map workspace', 'Espacio de trabajo del mapa'],
  'map.region': ['Map of Puerto Rico', 'Mapa de Puerto Rico'],
  'map.unavailable': ['Map unavailable: {reason}', 'Mapa no disponible: {reason}'],
  'map.link_unreadable': [
    'This map link could not be read. The map shows your own view.',
    'No se pudo leer este enlace del mapa. El mapa muestra tu propia vista.',
  ],
  'map.link_cut': [
    'This map link is not complete. The map shows what is left of it.',
    'Este enlace del mapa no está completo. El mapa muestra lo que queda de él.',
  ],
  // Said at the first change a person makes in the view of a link.
  'map.link_left': [
    'This view came from a link. It is not saved as your map, and a reload will not bring it back. Go back to open the link again.',
    'Esta vista vino de un enlace. No se guarda como tu mapa, y recargar la página no la trae de vuelta. Vuelve atrás para abrir el enlace otra vez.',
  ],
  // A link or a bookmark from another version of the page. The names are those that it uses itself.
  'map.partly_known': [
    'This view also names something that this map does not have: {names}. The rest is shown.',
    'Esta vista también nombra algo que este mapa no tiene: {names}. Se muestra lo demás.',
  ],
  'map.settings_partly_known': [
    'Your saved map settings also name something that this map does not have: {names}. The rest is as you left it.',
    'Tus ajustes guardados del mapa también nombran algo que este mapa no tiene: {names}. Lo demás está como lo dejaste.',
  ],
  // The names of the engine's own parts.
  'map.canvas': ['Interactive map', 'Mapa interactivo'],
  'map.zoom_in': ['Zoom in', 'Acercar'],
  'map.zoom_out': ['Zoom out', 'Alejar'],
  'map.credits': ['Show or hide the credits of the map', 'Mostrar u ocultar los créditos del mapa'],
  'map.close_tools': ['Close the tools', 'Cerrar las herramientas'],

  // ── State of a layer ──
  // "Unavailable" and "no records" are two different answers and never stand for each other.
  'status.idle': ['Not loaded yet', 'Sin cargar'],
  'status.loading': ['Loading', 'Cargando'],
  'status.ready': ['Loaded', 'Cargada'],
  'status.empty': ['No records', 'Sin registros'],
  'status.unavailable': ['Unavailable', 'No disponible'],
  'status.unavailable_because': ['Unavailable: {reason}', 'No disponible: {reason}'],
  'status.error': ['Could not load', 'No se pudo cargar'],
  'status.retry': ['Try again', 'Intentar otra vez'],
  // Codes of the layer runtime, see `reasonText`.
  'reason.network': ['The source did not answer.', 'La fuente no respondió.'],
  'reason.http': ['The source answered with error {status}.', 'La fuente respondió con el error {status}.'],
  'reason.unreadable': ['The answer of the source could not be read.', 'No se pudo leer la respuesta de la fuente.'],
  'reason.not_drawn': ['The map could not draw this layer.', 'El mapa no pudo dibujar esta capa.'],
  'reason.offline': ['This saved copy does not include this data.', 'Esta copia guardada no incluye estos datos.'],
  'status.partial': ['Part of this data is missing. {reason}', 'Falta parte de estos datos. {reason}'],
  'status.computed': ['COMPUTED', 'CALCULADO'],
  'status.display_only': ['display only', 'solo para ver'],

  'count.records': [
    { one: '{count} record', other: '{count} records' },
    { one: '{count} registro', other: '{count} registros' },
  ],
  'count.placed': ['{placed} of {total} on the map', '{placed} de {total} en el mapa'],
  'count.unlocated': [
    { one: '{count} without a location', other: '{count} without a location' },
    { one: '{count} sin ubicación', other: '{count} sin ubicación' },
  ],

  // ── Where a record is drawn ──
  'placement.own_location': ['Own location', 'Ubicación propia'],
  'placement.stand_in': ['Approximate place', 'Lugar aproximado'],
  'placement.stand_in_municipio': ['Approximate: municipio {municipio}', 'Aproximado: municipio {municipio}'],
  'placement.unlocated': ['No location', 'Sin ubicación'],

  // ── Signs a mark can carry besides its colour ──
  'mark.stand_in': ['Ring: approximate place', 'Anillo: lugar aproximado'],
  'mark.stack': ['Number: alerts that share one point', 'Número: alertas en un mismo punto'],
  'mark.critical': ['Thick outline: critical for life safety', 'Borde grueso: crítica para la vida'],
  'mark.flooding': ['Thick light outline: in flood', 'Borde claro y grueso: en inundación'],
  'mark.stale': ['Faded: old reading', 'Tenue: lectura vieja'],
  'mark.coded': ['White outline: USGS names its aquifer', 'Borde blanco: el USGS indica su acuífero'],

  // ── Groups ──
  'group.administrative': ['Boundaries', 'Límites'],
  'group.hydrography': ['Rivers, lakes and groundwater', 'Ríos, lagos y agua subterránea'],
  'group.water_assets': ['Water and wastewater', 'Agua y aguas usadas'],
  'group.power_assets': ['Power', 'Electricidad'],
  'group.operations': ['Alerts and events', 'Alertas y eventos'],
  'group.hydromet': ['Rain, rivers and drought', 'Lluvia, ríos y sequía'],
  'group.ecology': ['Nature', 'Naturaleza'],
  'group.context': ['Live from the network', 'En vivo de la red'],
  'subgroup.surface_water': ['Surface water', 'Agua superficial'],
  'subgroup.groundwater': ['Groundwater', 'Agua subterránea'],
  'subgroup.asset_file': ['From the asset file', 'Del archivo de activos'],
  'subgroup.inventory': ['From the hydrologic inventory', 'Del inventario hidrológico'],
  'subgroup.observations': ['Observations', 'Observaciones'],
  'subgroup.nws': ['National Weather Service', 'Servicio Nacional de Meteorología'],
  'subgroup.terrain': ['Terrain', 'Terreno'],

  // ── Bands: a layer moves up and down inside its own ──
  'band.context': ['Pictures from the network', 'Imágenes de la red'],
  'band.areas': ['Areas', 'Áreas'],
  'band.lines': ['Lines', 'Líneas'],
  'band.points': ['Points', 'Puntos'],
  'band.labels': ['Names', 'Nombres'],

  // ── Layers ── the English names equal the titles in config/gis_workspace_layers.json
  'layer.nws_radar': ['NWS radar', 'Radar del NWS'],
  'layer.nws_warnings': ['NWS warnings', 'Avisos del NWS'],
  'layer.hillshade': ['Hillshade and 3D terrain', 'Relieve sombreado y terreno 3D'],
  'layer.drought_footprint': ['Drought footprint', 'Extensión de la sequía'],
  'layer.watersheds': ['Watersheds (HUC10)', 'Cuencas (HUC10)'],
  'layer.municipio_status': ['Municipio status', 'Estado por municipio'],
  'layer.municipios': ['Municipios', 'Municipios'],
  'layer.aquifers': ['Aquifers', 'Acuíferos'],
  'layer.barrios': ['Barrios', 'Barrios'],
  'layer.wetlands': ['Wetlands', 'Humedales'],
  'layer.waterbodies': ['Waterbodies and reservoirs', 'Cuerpos de agua y embalses'],
  'layer.ponds_lakes': ['Ponds and lakes (wetland mapping)', 'Charcas y lagos (mapa de humedales)'],
  'layer.streams_canals': ['Streams and canals', 'Ríos, quebradas y canales'],
  'layer.tanks': ['Water tanks', 'Tanques de agua'],
  'layer.pump_stations': ['Pump stations', 'Estaciones de bombeo'],
  'layer.wells': ['Wells', 'Pozos'],
  'layer.springs': ['Springs', 'Manantiales'],
  'layer.intakes': ['Water intakes', 'Tomas de agua'],
  'layer.treatment_plants': ['Water treatment plants', 'Plantas de tratamiento de agua'],
  'layer.wastewater_plants': ['Wastewater plants', 'Plantas de aguas usadas'],
  'layer.dams': ['Dams', 'Represas'],
  'layer.inventory_gauges': ['Gauges in the hydrologic inventory', 'Medidores del inventario hidrológico'],
  'layer.water_monitoring_sites': ['Water monitoring sites', 'Puntos de monitoreo de agua'],
  'layer.other_assets': ['Other assets', 'Otros activos'],
  'layer.water_infrastructure': ['Water infrastructure', 'Infraestructura de agua'],
  'layer.wastewater_assets': ['Wastewater assets', 'Activos de aguas usadas'],
  'layer.power_assets': ['Power assets', 'Activos eléctricos'],
  'layer.service_events': ['Service events', 'Eventos de servicio'],
  'layer.river_gauges': ['River gauges', 'Medidores de ríos'],
  'layer.other_alerts': ['Other alerts', 'Otras alertas'],
  'layer.hazard_alerts': ['Hazard alerts', 'Alertas de peligro'],

  // ── Subjects of the municipio fill ── the short name is the one on a button
  'subject.drought': ['Drought (U.S. Drought Monitor)', 'Sequía (U.S. Drought Monitor)'],
  'subject.drought.short': ['Drought', 'Sequía'],
  'subject.event_density': ['Service events per municipio', 'Eventos de servicio por municipio'],
  'subject.event_density.short': ['Density', 'Densidad'],
  'subject.rainfall': ['Daily rainfall (Stage IV)', 'Lluvia diaria (Stage IV)'],
  'subject.rainfall.short': ['Rainfall', 'Lluvia'],
  'unit.events': ['events', 'eventos'],
  'unit.inches': ['inches', 'pulgadas'],

  // ── Classes ──
  'class.no_data': ['No data', 'Sin datos'],
  'class.event.earthquake': ['Earthquake', 'Sismo'],
  'class.event.other': ['Other service events', 'Otros eventos de servicio'],
  'class.power.substation': ['Substation', 'Subestación'],
  'class.power.transmission': ['Transmission corridor', 'Corredor de transmisión'],
  'class.power.hydro': ['Hydroelectric plant', 'Planta hidroeléctrica'],
  'class.power.natural_gas': ['Natural gas plant', 'Planta de gas natural'],
  'class.power.fuel_oil': ['Fuel oil plant', 'Planta de petróleo'],
  'class.power.coal': ['Coal plant', 'Planta de carbón'],
  'class.power.fuel_oil_gas': ['Fuel oil and gas plant', 'Planta de petróleo y gas'],
  'class.power.solar': ['Solar plant', 'Planta solar'],
  'class.power.other': ['Other power assets', 'Otros activos eléctricos'],
  'class.water.waterworks': ['Waterworks', 'Instalación de acueducto'],
  'class.water.reservoir': ['Reservoir', 'Embalse'],
  'class.water.treatment': ['Treatment plant', 'Planta de tratamiento'],
  'class.water.pumping_station': ['Pumping station', 'Estación de bombeo'],
  'class.water.irrigation_canal': ['Irrigation canal', 'Canal de riego'],
  'class.water.canal_feature': ['Part of a canal', 'Parte de un canal'],
  'class.water.historic_aqueduct': ['Historic aqueduct', 'Acueducto histórico'],
  'class.water.historic_waterworks': ['Historic waterworks', 'Instalación histórica de acueducto'],
  'class.water.other': ['Other water infrastructure', 'Otra infraestructura de agua'],
  'class.monitoring.water_quality': ['Water-quality sampling site', 'Punto de muestreo de calidad de agua'],
  'class.monitoring.stream_gage': ['Stream gage', 'Medidor de río o quebrada'],
  'class.monitoring.groundwater_well': ['Groundwater well', 'Pozo de agua subterránea'],
  'class.monitoring.drought_area': ['Drought area of a municipio', 'Área de sequía de un municipio'],
  'class.monitoring.lake': ['Lake', 'Lago'],
  'class.monitoring.rain_gauge': ['Rain gauge', 'Pluviómetro'],
  'class.monitoring.tide_gauge': ['Tide gauge', 'Mareógrafo'],
  'class.monitoring.other': ['Other monitoring sites', 'Otros puntos de monitoreo'],
  'class.wastewater.treatment': ['Wastewater treatment', 'Tratamiento de aguas usadas'],
  'class.wastewater.other': ['Other wastewater assets', 'Otros activos de aguas usadas'],
  'class.other_assets.telecom': ['Telecom', 'Telecomunicaciones'],
  'class.other_assets.fuel': ['Fuel', 'Combustible'],
  'class.other_assets.other': ['Other kinds', 'Otros tipos'],
  'class.severity.5': ['5 · Extreme', '5 · Extrema'],
  'class.severity.4': ['4 · Severe', '4 · Severa'],
  'class.severity.3': ['3 · Elevated', '3 · Elevada'],
  'class.severity.2': ['2 · Moderate', '2 · Moderada'],
  'class.severity.1': ['1 · Low', '1 · Baja'],
  'class.severity.0': ['0 · Informational', '0 · Informativa'],
  'class.severity.none': ['No severity given', 'Sin severidad indicada'],
  'class.flood.major': ['Major flood', 'Inundación mayor'],
  'class.flood.moderate': ['Moderate flood', 'Inundación moderada'],
  'class.flood.minor': ['Minor flood', 'Inundación menor'],
  'class.flood.action': ['Action stage', 'Nivel de acción'],
  'class.flood.no_flooding': ['Below flood stage', 'Bajo el nivel de inundación'],
  'class.flood.low_threshold': ['Low water', 'Agua baja'],
  'class.flood.other': ['No thresholds or no current reading', 'Sin umbrales o sin lectura al día'],
  'class.drought.none': ['No drought', 'Sin sequía'],
  'class.drought.d0': ['D0 · Abnormally dry', 'D0 · Anormalmente seco'],
  'class.drought.d1': ['D1 · Moderate drought', 'D1 · Sequía moderada'],
  'class.drought.d2': ['D2 · Severe drought', 'D2 · Sequía severa'],
  'class.drought.d3': ['D3 · Extreme drought', 'D3 · Sequía extrema'],
  'class.drought.d4': ['D4 · Exceptional drought', 'D4 · Sequía excepcional'],
  'class.drought.unknown': ['Category not known', 'Categoría desconocida'],
  'class.events.none': ['No events', 'Sin eventos'],
  'class.events.from_1': ['1–79 events', '1–79 eventos'],
  'class.events.from_80': ['80–199 events', '80–199 eventos'],
  'class.events.from_200': ['200–449 events', '200–449 eventos'],
  'class.events.from_450': ['450 or more events', '450 eventos o más'],
  'class.rain.from_0': ['Less than 0.1 in', 'Menos de 0.1 pulg.'],
  'class.rain.from_0_1': ['0.1–0.5 in', '0.1–0.5 pulg.'],
  'class.rain.from_0_5': ['0.5–1 in', '0.5–1 pulg.'],
  'class.rain.from_1': ['1–2 in', '1–2 pulg.'],
  'class.rain.from_2': ['2–3 in', '2–3 pulg.'],
  'class.rain.from_3': ['3 in or more · heavy-rain alert', '3 pulg. o más · alerta de lluvia fuerte'],
  'class.aquifer.north_coast_upper': ['North Coast limestone, upper aquifer', 'Caliza de la Costa Norte, acuífero superior'],
  'class.aquifer.north_coast_lower': ['North Coast limestone, lower aquifer', 'Caliza de la Costa Norte, acuífero inferior'],
  'class.aquifer.south_coast': ['South Coast aquifer', 'Acuífero de la Costa Sur'],
  'class.aquifer.alluvial_valley': ['Alluvial-valley aquifer', 'Acuífero de valle aluvial'],
  'class.aquifer.rock': ['Volcanic, igneous and sedimentary rock', 'Roca volcánica, ígnea y sedimentaria'],
  'class.aquifer.other': ['Other aquifers', 'Otros acuíferos'],
  'class.waterbody.reservoir': ['Reservoir', 'Embalse'],
  'class.waterbody.other': ['Other waterbodies', 'Otros cuerpos de agua'],
  'class.stream.canal': ['Canal or ditch', 'Canal o zanja'],
  'class.stream.other': ['Streams, rivers and other flow lines', 'Ríos, quebradas y otras líneas de flujo'],
  'class.wetland.estuarine': ['Estuarine and marine wetland', 'Humedal estuarino y marino'],
  'class.wetland.emergent': ['Freshwater wetland with grasses', 'Humedal de agua dulce con hierbas'],
  'class.wetland.forested': ['Freshwater wetland with trees or shrubs', 'Humedal de agua dulce con árboles o arbustos'],
  'class.wetland.other': ['Other wetlands', 'Otros humedales'],
  'class.well.monitored_now': ['Monitored now', 'Se mide al presente'],
  'class.well.historical_only': ['Old readings only', 'Solo lecturas viejas'],
  'class.well.no_readings': ['No readings', 'Sin lecturas'],
  'class.well.readings_absent': ['Readings not on this server', 'Lecturas fuera de este servidor'],
  'class.well.other': ['State not known', 'Estado desconocido'],
  'class.bubble.small': ['Fewer than 30 records', 'Menos de 30 registros'],
  'class.bubble.medium': ['30 to 79 records', '30 a 79 registros'],
  'class.bubble.large': ['80 records or more', '80 registros o más'],
  'class.trace.proximity': ['Dotted: nearest asset, not a verified circuit', 'Punteada: activo más cercano, no un circuito verificado'],
  'class.trace.other': ['Recorded link', 'Enlace documentado'],

  // ── Fields ──
  'field.affected_area': ['Affected area', 'Área afectada'],
  'field.alert_id': ['Alert ID', 'Identificador de la alerta'],
  'field.aq_code': ['Aquifer code', 'Código del acuífero'],
  'field.aq_name': ['Aquifer', 'Acuífero'],
  'field.area_km2': ['Area (km²)', 'Área (km²)'],
  'field.asset_id': ['Asset ID', 'Identificador del activo'],
  'field.asset_name': ['Asset', 'Activo'],
  'field.asset_subtype': ['Kind', 'Subtipo'],
  'field.asset_type': ['Type', 'Tipo'],
  'field.category': ['Drought category', 'Categoría de sequía'],
  'field.class': ['Class', 'Clase'],
  'field.code': ['Wetland code', 'Código del humedal'],
  'field.coded': ['Aquifer named by USGS', 'Acuífero indicado por el USGS'],
  'field.confidence': ['Confidence', 'Confianza'],
  'field.coord_confidence': ['Certainty of the place', 'Certeza del lugar'],
  'field.coordinate_source': ['Place taken from', 'Origen del lugar'],
  'field.end_at': ['End', 'Fin'],
  'field.end_time': ['End', 'Fin'],
  'field.event_id': ['Event ID', 'Identificador del evento'],
  'field.event_type': ['Type', 'Tipo'],
  'field.evidence_tier': ['Evidence tier', 'Nivel de evidencia'],
  'field.flood_category': ['Flood category', 'Categoría de inundación'],
  'field.flooding': ['In flood', 'En inundación'],
  'field.flow_type': ['Kind', 'Tipo'],
  'field.geoid': ['Census code', 'Código del Censo'],
  'field.group_key': ['Aquifer record', 'Registro del acuífero'],
  'field.huc8': ['Subbasin', 'Subcuenca'],
  'field.id': ['ID', 'Identificador'],
  'field.is_critical': ['Critical for life safety', 'Crítica para la vida'],
  'field.island': ['Island', 'Isla'],
  'field.kind': ['Kind', 'Tipo'],
  'field.level': ['Watershed level', 'Nivel de la cuenca'],
  'field.lid': ['Gauge ID', 'Identificador del medidor'],
  'field.municipalities': ['Municipios', 'Municipios'],
  'field.municipality': ['Municipio', 'Municipio'],
  'field.municipio': ['Municipio', 'Municipio'],
  'field.name': ['Name', 'Nombre'],
  'field.observation_stale': ['Old reading', 'Lectura vieja'],
  'field.operator': ['Operator', 'Operador'],
  'field.polygon_id': ['Shape ID', 'Identificador de la forma'],
  'field.reported_customers_or_users': ['Customers reported', 'Clientes informados'],
  'field.review_status': ['Review', 'Revisión'],
  'field.sectors_impacted': ['Sectors affected', 'Sectores afectados'],
  'field.severity': ['Severity', 'Severidad'],
  'field.soil_drainage_class': ['Soil drainage', 'Drenaje del suelo'],
  'field.soil_hydrologic_group': ['Hydrologic soil group', 'Grupo hidrológico del suelo'],
  'field.source_ref': ['Source reference', 'Referencia de la fuente'],
  'field.source_title': ['Title', 'Título'],
  'field.sources': ['Number of sources', 'Número de fuentes'],
  'field.stage': ['Water level', 'Nivel del agua'],
  'field.stage_unit': ['Unit', 'Unidad'],
  'field.start_at': ['Start', 'Inicio'],
  'field.start_time': ['Start', 'Inicio'],
  'field.state': ['Readings', 'Lecturas'],
  'field.status': ['Status', 'Estado'],
  'field.status_text': ['Details', 'Detalles'],
  'field.valid_time': ['Time of reading', 'Hora de la lectura'],
  'field.value': ['Value', 'Valor'],
  'field.wetland_type': ['Type', 'Tipo'],

  // ── Why a control cannot be used ──
  'reason.color_classes': ['Its colours show classes, so they stay fixed.', 'Sus colores muestran clases, por eso no cambian.'],
  'reason.color_picture': ['This layer is a finished picture. Its colours come from the service.', 'Esta capa es una imagen ya hecha. Sus colores vienen del servicio.'],
  'reason.size_classes': ['Colour and size stay fixed on a layer that shows classes.', 'El color y el tamaño no cambian en una capa que muestra clases.'],
  'reason.size_bubbles': ['The size of a bubble shows how many records it holds.', 'El tamaño de una burbuja muestra cuántos registros tiene.'],
  'reason.size_area': ['An area keeps the size it has on the ground.', 'Un área conserva el tamaño que tiene en el terreno.'],
  'reason.size_picture': ['This layer is a picture. It has no marks to resize.', 'Esta capa es una imagen. No tiene marcas que cambiar de tamaño.'],
  'reason.labels_none': ['No names are drawn for this layer. Point at a mark to read about it.', 'Esta capa no dibuja nombres. Señala una marca para leer sobre ella.'],
  'reason.labels_many': ['This layer has too many records to write their names on the map.', 'Esta capa tiene demasiados registros para escribir sus nombres en el mapa.'],
  'reason.labels_picture': ['This layer is a picture. It has no names.', 'Esta capa es una imagen. No tiene nombres.'],
  'reason.cluster_none': ['This layer always draws each record by itself.', 'Esta capa siempre dibuja cada registro por separado.'],
  'reason.cluster_picture': ['This layer is a picture. It has no points to group.', 'Esta capa es una imagen. No tiene puntos que agrupar.'],
  'reason.opacity_hillshade': ['The map cannot make the hillshade more transparent.', 'El mapa no puede hacer más transparente el relieve sombreado.'],

  // ── Modes ──
  'mode.overview': ['Overview', 'Resumen'],
  'mode.hydrology': ['Hydrology', 'Hidrología'],
  'mode.water_infrastructure': ['Water infrastructure', 'Infraestructura de agua'],
  'mode.energy': ['Energy', 'Energía'],
  'mode.hazards': ['Hazards', 'Peligros'],
  'mode.biodiversity': ['Biodiversity', 'Biodiversidad'],
  'mode.marine_coastal': ['Marine and coastal', 'Marino y costero'],
  'mode.geology': ['Geology', 'Geología'],
  'mode.terrain': ['Terrain', 'Terreno'],
  'mode.land_use': ['Land use', 'Uso de terrenos'],
  'reason.no_land_use': ['This repository has no land-use data.', 'Este repositorio no tiene datos de uso de terrenos.'],

  'preset.assets': ['Assets only', 'Solo activos'],
  'preset.event_density': ['Service events per municipio', 'Eventos de servicio por municipio'],
  'preset.surface_water': ['Surface water', 'Agua superficial'],
  'preset.groundwater': ['Groundwater', 'Agua subterránea'],
  'preset.drinking_water': ['Drinking water', 'Agua potable'],
  'preset.wastewater': ['Wastewater', 'Aguas usadas'],
  'preset.rain_and_rivers': ['Rain and rivers', 'Lluvia y ríos'],
  'preset.live_weather': ['Live weather (needs the network)', 'Tiempo en vivo (necesita la red)'],

  // ── Notes of the modes: what each one shows ──
  'narrative.overview': [
    'Power, water and wastewater assets with recent service events. The colour of a municipio shows drought, or another subject you choose.',
    'Activos eléctricos, de agua y de aguas usadas con eventos de servicio recientes. El color de un municipio muestra la sequía u otro tema que escojas.',
  ],
  'narrative.hydrology': [
    'Watersheds, waterbodies, streams, canals and river gauges. You can add aquifers, wells, springs, wetlands, rainfall and drought.',
    'Cuencas, cuerpos de agua, ríos, quebradas, canales y medidores de ríos. Puedes añadir acuíferos, pozos, manantiales, humedales, lluvia y sequía.',
  ],
  'narrative.water_infrastructure': [
    'Waterworks, reservoirs, pumping, treatment and canals from the asset file, beside the dams, plants, pump stations and tanks of the hydrologic inventory.',
    'Acueductos, embalses, bombeo, tratamiento y canales del archivo de activos, junto a las represas, plantas, estaciones de bombeo y tanques del inventario hidrológico.',
  ],
  'narrative.energy': [
    'Power plants, substations and transmission corridors. The Dependencies tool draws the links between power and water assets.',
    'Plantas eléctricas, subestaciones y corredores de transmisión. La herramienta Dependencias dibuja los enlaces entre activos eléctricos y de agua.',
  ],
  'narrative.hazards': [
    'Hazard alerts inside a time window, and river gauges by flood category. You can add other alerts, rainfall, drought, radar and warnings.',
    'Alertas de peligro dentro de un periodo, y medidores de ríos por categoría de inundación. Puedes añadir otras alertas, lluvia, sequía, radar y avisos.',
  ],
  'narrative.biodiversity': [
    'Mapped wetlands by type, with waterbodies and watersheds.',
    'Humedales por tipo, con cuerpos de agua y cuencas.',
  ],
  'narrative.marine_coastal': [
    'Estuarine and marine wetlands along the coast, with waterbodies.',
    'Humedales estuarinos y marinos a lo largo de la costa, con cuerpos de agua.',
  ],
  'narrative.geology': [
    'Principal aquifers, with wells and springs.',
    'Acuíferos principales, con pozos y manantiales.',
  ],
  'narrative.terrain': [
    'Hillshade and 3D terrain, with watersheds and streams.',
    'Relieve sombreado y terreno 3D, con cuencas, ríos y quebradas.',
  ],

  // ── Notes of the modes: what each one cannot show ──
  'caveat.withheld': [
    'The positions of some facilities are kept back. Their layers are not on the map, also where this text names them.',
    'Las posiciones de algunas instalaciones se reservan. Sus capas no están en el mapa, aunque este texto las nombre.',
  ],
  'caveat.unlocated': [
    'Records without a location are not on the map. Each layer says how many it shows out of its total.',
    'Los registros sin ubicación no están en el mapa. Cada capa dice cuántos muestra de su total.',
  ],
  'caveat.drought_status': [
    'Drought data is not stored with the application. Until it is refreshed the fill reads "unavailable", which does not mean "no drought".',
    'Los datos de sequía no vienen con la aplicación. Hasta que se actualicen, el color dice "no disponible", lo que no significa "sin sequía".',
  ],
  'caveat.drought_footprint': [
    'The drought footprint is not stored with the application. Until it is refreshed it reads "unavailable", which does not mean "no drought".',
    'La extensión de la sequía no viene con la aplicación. Hasta que se actualice dice "no disponible", lo que no significa "sin sequía".',
  ],
  'caveat.events_sample': [
    'The map draws a sample of recent service events. Most of them are at an approximate place.',
    'El mapa dibuja una muestra de eventos de servicio recientes. La mayoría está en un lugar aproximado.',
  ],
  'caveat.mona': [
    'On Mona only wells, springs and gauges are mapped.',
    'En Mona solo hay pozos, manantiales y medidores en el mapa.',
  ],
  'caveat.wells': [
    'If the readings of a well are not on this server, the map says so. It does not mean that the well has none.',
    'Si las lecturas de un pozo no están en este servidor, el mapa lo dice. No significa que el pozo no tenga lecturas.',
  ],
  'caveat.two_sources': [
    'The asset file and the hydrologic inventory overlap: one facility can be in both. Their numbers are never added.',
    'El archivo de activos y el inventario hidrológico se solapan: una instalación puede estar en ambos. Sus números nunca se suman.',
  ],
  'caveat.few_power': [
    'Only part of the power system is mapped. An empty place on the map does not mean that nothing is there.',
    'Solo una parte del sistema eléctrico está en el mapa. Un lugar vacío en el mapa no significa que no haya nada.',
  ],
  'caveat.proximity': [
    'A dotted link joins an asset to the nearest one. It is an estimate, not a verified circuit.',
    'Un enlace punteado une un activo con el más cercano. Es un estimado, no un circuito verificado.',
  ],
  'caveat.time_window': [
    'The window ends at the newest alert that has started, not today. The timeline shows the dates of the data.',
    'El periodo termina en la alerta más reciente que ya comenzó, no hoy. La línea de tiempo muestra las fechas de los datos.',
  ],
  'caveat.stand_in': [
    'A ring marks an approximate place: the municipio is known, the exact spot is not.',
    'Un anillo marca un lugar aproximado: se conoce el municipio, no el punto exacto.',
  ],
  'caveat.stack': [
    'Alerts that share one point are drawn once, with their number.',
    'Las alertas que comparten un punto se dibujan una vez, con su número.',
  ],
  'caveat.nws': [
    'Radar and warnings come live from the National Weather Service. They are for display only: this application does not store or check them.',
    'El radar y los avisos vienen en vivo del Servicio Nacional de Meteorología. Son solo para ver: esta aplicación no los guarda ni los verifica.',
  ],
  'caveat.wetlands_only': [
    'Wetlands are the only nature data here. There are no species and no protected areas.',
    'Los humedales son los únicos datos de naturaleza aquí. No hay especies ni áreas protegidas.',
  ],
  'caveat.wetland_age': [
    'Most of the wetland map was drawn from pictures of the 1980s.',
    'La mayor parte del mapa de humedales se dibujó con imágenes de los años 80.',
  ],
  'caveat.no_open_water': [
    'Open water is left out. There are no sea depths, reefs or coastal barriers in this data.',
    'El mar abierto no está incluido. Estos datos no tienen profundidades del mar, arrecifes ni barreras costeras.',
  ],
  'caveat.caves': [
    'Cave locations are protected and never drawn. Some springs and wells carry the name of a cave because their published source does.',
    'La ubicación de las cuevas está protegida y nunca se dibuja. Algunos manantiales y pozos llevan el nombre de una cueva porque así los publica su fuente.',
  ],
  'caveat.terrain_display': [
    'For display only. The tiles mix elevation sources and height references, and the relief is drawn 1.3 times higher than it is. Do not read heights from it.',
    'Solo para ver. Las imágenes mezclan fuentes de elevación y referencias de altura, y el relieve se dibuja 1.3 veces más alto de lo que es. No leas alturas en él.',
  ],
  'caveat.terrain_network': [
    'The relief comes from the network. Without a connection it reads "unavailable".',
    'El relieve viene de la red. Sin conexión dice "no disponible".',
  ],

  // ── Basemaps ──
  'basemap.osm': ['OpenStreetMap', 'OpenStreetMap'],
  'basemap.satellite': ['Satellite imagery (Esri)', 'Imágenes de satélite (Esri)'],
  // Administrative boundaries, not a shoreline: never called a coast.
  'basemap.local': ['Municipio and barrio outlines', 'Límites de municipios y barrios'],

  // ── Where the arrangement is kept, and why it is not: REASONS in state/persistence.js ──
  'saving.file': ['Saved in your user workspace', 'Se guarda en tu espacio de usuario'],
  'saving.browser': ['Saved in this browser only', 'Se guarda solo en este navegador'],
  'saving.guest': [
    'You are here as a guest. Your changes last until you close the page.',
    'Estás aquí como invitado. Tus cambios duran hasta que cierres la página.',
  ],
  'saving.key_required': [
    'The server asks for an API key. Set it in System & Tools to keep your changes.',
    'El servidor pide una clave de API. Ponla en System & Tools para guardar tus cambios.',
  ],
  'saving.refused': [
    'The server does not let this session save. Your changes last until you close the page.',
    'El servidor no permite guardar en esta sesión. Tus cambios duran hasta que cierres la página.',
  ],
  'saving.network': [
    'The server did not answer. Your next change tries again.',
    'El servidor no respondió. Tu próximo cambio lo intenta otra vez.',
  ],
  'saving.server_error': [
    'The server could not save your changes. Your next change tries again.',
    'El servidor no pudo guardar tus cambios. Tu próximo cambio lo intenta otra vez.',
  ],
  'saving.too_large': [
    'There is too much to save. Delete saved views or presets you no longer need.',
    'Hay demasiado que guardar. Borra vistas o ajustes guardados que ya no necesites.',
  ],
  'saving.rejected': [
    'The server did not accept your changes. Your next change tries again.',
    'El servidor no aceptó tus cambios. Tu próximo cambio lo intenta otra vez.',
  ],
  'saving.load_failed': [
    'The server did not answer when the page opened. What you saved there is not shown, and changes stay in this browser. Reload the page to try again.',
    'El servidor no respondió al abrir la página. Lo que guardaste allí no se muestra y los cambios se quedan en este navegador. Recarga la página para intentarlo otra vez.',
  ],
  'saving.no_user_workspace': [
    'This server has no user workspace. Your changes are saved in this browser only.',
    'Este servidor no tiene un espacio de usuario. Tus cambios se guardan solo en este navegador.',
  ],
  'saving.stored_file_unusable': [
    'What was saved cannot be read. Your next change replaces it.',
    'Lo guardado no se puede leer. Tu próximo cambio lo reemplaza.',
  ],
  'saving.storage_unavailable': [
    'This browser keeps no data for this page, or has no room left. Your changes last until you close the page.',
    'Este navegador no guarda datos de esta página o no le queda espacio. Tus cambios duran hasta que cierres la página.',
  ],

  // ── Tools ──
  'tool.measure': ['Measure', 'Medir'],
  'tool.area': ['Area', 'Área'],
  'tool.buffer': ['Buffer', 'Zona alrededor'],
  'tool.nearest': ['Nearest', 'Más cercano'],
  'tool.identify': ['Identify', 'Identificar'],
  'tool.query': ['Polygon query', 'Consulta por polígono'],
  'tool.trace': ['Dependencies', 'Dependencias'],
  'tool.scenario': ['Scenario', 'Escenario'],
  'tool.watershed': ['Watershed summary', 'Resumen de una cuenca'],

  // ── Workspace header and saved arrangements ──
  'workspace.open': ['Workspace modes and views', 'Modos y vistas del mapa'],
  'workspace.close': ['Close workspace controls', 'Cerrar controles del mapa'],
  'workspace.description': ['Choose a mode without moving the map. Keep or restore your own arrangements.', 'Escoge un modo sin mover el mapa. Guarda o restaura tus propios ajustes.'],
  'workspace.mode': ['Map mode', 'Modo del mapa'],
  'workspace.basemap': ['Basemap', 'Mapa base'],
  'workspace.mode_presets': ['Mode presets', 'Ajustes del modo'],
  'workspace.name': ['Arrangement name', 'Nombre del ajuste'],
  'workspace.save_view': ['Save current view', 'Guardar vista actual'],
  'workspace.save_preset': ['Save layer preset', 'Guardar ajuste de capas'],
  'workspace.saved_presets': ['Saved layer presets', 'Ajustes de capas guardados'],
  'workspace.no_views': ['No saved views.', 'No hay vistas guardadas.'],
  'workspace.no_presets': ['No saved layer presets.', 'No hay ajustes de capas guardados.'],
  'workspace.added': ['Added to this session. Check the saving status above.', 'Añadido a esta sesión. Consulta el estado de guardado arriba.'],
  'workspace.save_error': ['The arrangement could not be added. Check its name or remove an unused arrangement.', 'No se pudo añadir el ajuste. Verifica su nombre o elimina un ajuste que no uses.'],
  'workspace.restored': ['Arrangement restored.', 'Se restauró el ajuste.'],
  'workspace.restore_error': ['The arrangement is unavailable.', 'El ajuste no está disponible.'],
  'workspace.removed': ['Arrangement removed from this session.', 'Ajuste eliminado de esta sesión.'],
  'workspace.remove_named': ['Remove {name}', 'Eliminar {name}'],
  'workspace.share': ['Share link', 'Enlace para compartir'],
  'workspace.share_scope': ['Includes the map view and visible layers, not private saved arrangements, filters or time windows.', 'Incluye la vista del mapa y las capas visibles, no los ajustes privados guardados, filtros ni periodos.'],

  // ── Registered layer manager ──
  'workspace.modes_views': ['Modes & views', 'Modos y vistas'],
  'workspace.layer_manager': ['Layer manager', 'Gestor de capas'],
  'workspace.layer_search': ['Search layer names', 'Buscar nombres de capas'],
  'workspace.favourites_only': ['Favourite layers only', 'Solo capas favoritas'],
  'workspace.favourite': ['Favourite {name}', 'Favorita: {name}'],
  'workspace.layer_settings': ['Settings: {name}', 'Ajustes: {name}'],
  'workspace.layer_results': ['Layers listed: {count}', 'Capas en la lista: {count}'],
  'workspace.filtered_features': ['Mapped features after filters: {count}', 'Elementos en el mapa tras filtros: {count}'],
  'workspace.show_mode_layers': ['Show listed mode layers', 'Mostrar capas listadas del modo'],
  'workspace.hide_listed_layers': ['Hide listed layers', 'Ocultar capas listadas'],
  'workspace.custom_groups': ['Custom layer groups', 'Grupos de capas propios'],
  'workspace.groups_all': ['No group filter', 'Sin filtro de grupo'],
  'workspace.group_name': ['Group name', 'Nombre del grupo'],
  'workspace.save_group': ['Save listed layers as group', 'Guardar capas listadas como grupo'],
  'workspace.group_added': ['Group added to this session.', 'Grupo añadido a esta sesión.'],
  'workspace.remove_group': ['Remove this group', 'Eliminar este grupo'],
  'workspace.move_up': ['Move up', 'Mover arriba'],
  'workspace.move_down': ['Move down', 'Mover abajo'],
  'workspace.solo': ['Show alone / restore', 'Mostrar sola / restaurar'],
  'workspace.reset_layer': ['Reset layer', 'Restaurar capa'],
  'workspace.subject': ['Subject', 'Tema'],
  'workspace.style_opacity': ['Opacity (%)', 'Opacidad (%)'],
  'workspace.style_color': ['Colour', 'Color'],
  'workspace.style_size': ['Size factor', 'Factor de tamaño'],
  'workspace.style_labels': ['Labels', 'Nombres'],
  'workspace.style_cluster': ['Bubbles', 'Agrupar puntos'],
  'workspace.minzoom': ['Minimum zoom', 'Zoom mínimo'],
  'workspace.maxzoom': ['Maximum zoom', 'Zoom máximo'],
  'workspace.record_search': ['Filter record text', 'Filtrar texto de registros'],
  'workspace.class_filter': ['Filter classes', 'Filtrar clases'],
  'workspace.field_filter': ['Filter a field', 'Filtrar un campo'],
  'workspace.choose_field': ['Choose a field', 'Escoge un campo'],
  'workspace.field_values': ['Field values', 'Valores del campo'],
  'workspace.values_not_read': ['No values read yet.', 'Aún no se han leído valores.'],
  'workspace.empty_filter': ['No selection means no filter for this field.', 'Sin selección no hay filtro para este campo.'],
  'workspace.clear': ['Clear', 'Limpiar'],
  'workspace.access': ['Access', 'Acceso'],
  'workspace.sensitivity': ['Sensitivity', 'Sensibilidad'],
  'workspace.sensitivity_review': ['Source sensitivity review remains open; not cleared for release.', 'La revisión de sensibilidad de la fuente sigue abierta; no se autoriza la publicación.'],
  'workspace.legend': ['Visible layers and mapped features', 'Capas visibles y elementos en el mapa'],
  'workspace.legend_empty': ['No layers are switched on.', 'No hay capas activadas.'],
  'workspace.legend_unknown': ['Feature count not available', 'Cantidad de elementos no disponible'],

  // ── Workspace timeline, chart, table and inspector ──
  'workspace.timeline_scope': ['Dates use Puerto Rico time. Changes affect the matching displayed data even when a layer is opened later.', 'Las fechas usan la hora de Puerto Rico. Los cambios afectan los datos correspondientes, incluso si se abre una capa después.'],
  'workspace.current_window': ['Effective window: {from} to {to}', 'Periodo vigente: {from} a {to}'],
  'workspace.time_unbounded': ['No limit', 'Sin límite'],
  'workspace.time_default': ['Using the mode default.', 'Se usa el ajuste del modo.'],
  'workspace.time_announced': ['Announced alerts stay visible under the hazard-mode default.', 'Las alertas anunciadas siguen visibles con el ajuste del modo de peligros.'],
  'workspace.time_from': ['From (inclusive)', 'Desde (inclusive)'],
  'workspace.time_to': ['Through (inclusive)', 'Hasta (inclusive)'],
  'workspace.time_invalid': ['The first day must not be after the last day.', 'El primer día no puede ir después del último.'],
  'workspace.apply_time': ['Apply dates', 'Aplicar fechas'],
  'workspace.reset_time': ['Reset dates', 'Restaurar fechas'],
  'workspace.date_ledger': ['Date ledger for records read by this layer, not the full source denominator.', 'Registro de fechas de los elementos leídos por esta capa, no del universo de la fuente.'],
  'workspace.date_inside': ['Inside', 'Dentro'],
  'workspace.date_announced': ['Announced', 'Anunciados'],
  'workspace.date_outside': ['Outside', 'Fuera'],
  'workspace.date_undated': ['Undated', 'Sin fecha'],
  'workspace.date_read': ['Records read', 'Registros leídos'],
  'workspace.rainfall_note': ['Applies to the rainfall subject of the municipio fill; selecting a date does not create missing rainfall data.', 'Aplica al tema de lluvia del color municipal; escoger una fecha no crea datos de lluvia que falten.'],
  'workspace.rainfall_source_date': ['Data date', 'Fecha de datos'],
  'workspace.rainfall_day': ['Rainfall day', 'Día de lluvia'],
  'workspace.analysis_no_layers': ['No selectable vector layer is visible.', 'No hay capas vectoriales seleccionables visibles.'],
  'workspace.analysis_layer': ['Analytical layer', 'Capa de análisis'],
  'workspace.chart_classes': ['Mapped features by class', 'Elementos en el mapa por clase'],
  'workspace.chart_scope': ['Select a bar to highlight that class and restrict the table. Counts come from the same filtered features as the map, not the full dataset.', 'Selecciona una barra para resaltar la clase y limitar la tabla. Las cantidades usan los elementos filtrados del mapa, no el conjunto completo.'],
  'workspace.record_table': ['Filtered records', 'Registros filtrados'],
  'workspace.table_scope': ['Mapped: {mapped} · Without location: {unlocated}, before selecting a chart class.', 'Con ubicación: {mapped} · Sin ubicación: {unlocated}, antes de escoger una clase del gráfico.'],
  'workspace.clear_group': ['Clear highlighted class', 'Limpiar clase resaltada'],
  'workspace.previous': ['Previous', 'Anterior'],
  'workspace.next': ['Next', 'Siguiente'],
  'workspace.record_range': ['{from}–{to} of {count}', '{from}–{to} de {count}'],
  'workspace.no_record': ['Select a table record or map marker to inspect it.', 'Selecciona un registro de la tabla o del mapa para inspeccionarlo.'],
  'workspace.record_identity': ['Record identity', 'Identidad del registro'],
  'workspace.identity_unresolved': ['Unresolved identity', 'Identidad sin resolver'],
  'workspace.locate_record': ['Zoom to selected record', 'Acercar al registro seleccionado'],
  'workspace.clear_selection': ['Clear selected record', 'Limpiar registro seleccionado'],
  'workspace.not_on_map': ['This record is not on the filtered map.', 'Este registro no está en el mapa filtrado.'],

  // ── Overlay docks and source inspector ──
  'workspace.dock_panel': ['Dock this panel', 'Acoplar este panel'],
  'workspace.map_home': ['Fit archipelago', 'Ajustar al archipiélago'],
  'workspace.map_back': ['Previous map view', 'Vista anterior del mapa'],
  'workspace.dock_rail': ['Workspace panel rail', 'Barra de paneles del mapa'],
  'workspace.close_dock': ['Close {name} panel', 'Cerrar panel de {name}'],
  'workspace.move_panel': ['Dock position', 'Posición del panel'],
  'workspace.resize_left': ['Resize left dock', 'Cambiar ancho del panel izquierdo'],
  'workspace.resize_right': ['Resize right dock', 'Cambiar ancho del panel derecho'],
  'workspace.resize_bottom': ['Resize bottom dock', 'Cambiar altura del panel inferior'],
  'workspace.source_scope': ['Repository-local source manifest, not federation certification. Missing values and contract gaps remain unresolved.', 'Manifiesto local de fuentes, no certificación de la federación. Los valores ausentes y las brechas siguen sin resolver.'],
  'workspace.contract_gaps': ['Contract gaps', 'Brechas del contrato'],
  'workspace.context_source': ['Context source', 'Fuente de contexto'],

  // ── Map-only and spatial context actions ──
  'workspace.map_menu': ['Map context actions', 'Acciones del contexto del mapa'],
  'workspace.close_map_menu': ['Close map context menu', 'Cerrar menú del mapa'],
  'workspace.enter_map_only': ['Map only (Alt+M)', 'Solo mapa (Alt+M)'],
  'workspace.exit_map_only': ['Exit map only (Esc)', 'Salir de solo mapa (Esc)'],
  'workspace.filter_municipio': ['Filter named records to {name}', 'Filtrar registros con municipio a {name}'],
  'workspace.municipio_scope': ['Only layers whose records name a municipio are filtered. Other layers stay as they are; this does not assign a watershed or prove a location.', 'Solo se filtran capas cuyos registros nombran un municipio. Las demás capas no cambian; esto no asigna una cuenca ni verifica una ubicación.'],
  'workspace.clear_area': ['Clear area filter', 'Limpiar filtro de área'],
  'workspace.area_active': ['Area filter: {name}', 'Filtro de área: {name}'],

  // ── Panels ──
  'workspace.ws_title': ["Watershed answer", "Consulta de cuenca"],
  'workspace.ws_disclaimer': ["Records are assigned by point, not by clipped area. A HUC10 is not a flow path, and being in the same watershed is never exposure.", "Los registros se asignan por punto, no por área recortada. Un HUC10 no es una ruta de flujo y compartir cuenca nunca implica exposición."],
  'workspace.ws_sensitive': ["Restricted, sensitive, uncertain and unregistered identities are withheld. No full coverage or release approval is claimed.", "Se retienen las identidades restringidas, sensibles, inciertas o no registradas. No se afirma cobertura total ni aprobación de divulgación."],
  'workspace.ws_choose': ["Choose HUC10 watershed", "Elegir cuenca HUC10"],
  'workspace.ws_simplified': ["29 simplified HUC10 outlines · layer version {version}", "29 polígonos HUC10 simplificados · versión de capa {version}"],
  'workspace.ws_filter_apply': ['Filter verified public points', 'Filtrar puntos públicos verificados'],
  'workspace.ws_filter_checking': ['Checking admitted point identities and source versions; layers not yet verified remain unfiltered.', 'Comprobando identidades admitidas y versiones de fuentes; las capas aún no verificadas siguen sin filtro.'],
  'workspace.ws_filter_scoped': ['Verified public point layers following this area:', 'Capas de puntos públicos verificadas que siguen esta área:'],
  'workspace.ws_filter_unavailable': ['No point layer has verified scope; other layers remain unfiltered.', 'Ninguna capa de puntos tiene alcance verificado; las demás capas siguen sin filtro.'],
  'workspace.ws_filter_inactive': ['Watershed filter is not active.', 'El filtro de cuenca no está activo.'],
  'workspace.ws_inventory_wide': ['Inventory-wide', 'Todo el inventario'],
  'workspace.ws_filter_scope': ['The chosen HUC10 outline and admitted public points follow the area. Other layers, including unresolved facility and shape layers, are unchanged. Filtered counts are scoped; inventory totals remain global. No exposure is implied.', 'El contorno HUC10 elegido y los puntos públicos admitidos siguen el área. Las demás capas, incluidas instalaciones y geometrías sin resolver, no cambian. Los recuentos filtrados son acotados; los totales del inventario siguen siendo globales. No se implica exposición.'],
  'workspace.ws_run': ["Analyze watershed", "Analizar cuenca"],
  'workspace.ws_pick': ["Pick watershed on map", "Elegir cuenca en el mapa"],
  'workspace.ws_pick_cancel': ["Cancel map pick", "Cancelar selección en mapa"],
  'workspace.ws_pick_help': ["Click or tap an outline, or pan the map and press Enter at its free-frame center. Escape cancels.", "Pulsa un contorno, o desplaza el mapa y pulsa Entrar en el centro libre. Escape cancela."],
  'workspace.ws_pick_none': ["No rendered HUC10 here. Try another point or cancel.", "No hay HUC10 dibujada aquí. Prueba otro punto o cancela."],
  'workspace.ws_pick_multiple': ["Several HUC10 outlines match. Choose one.", "Coinciden varias cuencas HUC10. Elige una."],
  'workspace.ws_pick_dock': ["Dock this panel to pick a HUC10 directly on the map.", "Acopla este panel para elegir una HUC10 directamente en el mapa."],
  'workspace.ws_fit': ["Show watershed on map", "Mostrar cuenca en el mapa"],
  'workspace.ws_loading': ["Checking local source evidence…", "Comprobando evidencia de fuentes locales…"],
  'workspace.ws_unavailable': ["Watershed source unavailable; no zero or membership is inferred.", "Fuente de cuenca no disponible; no se infiere cero ni pertenencia."],
  'workspace.ws_retry': ["Try again", "Reintentar"],
  'workspace.ws_denominator': ["{count} fixed sources, {actual} served source ledgers. Do not add source counts.", "{count} fuentes fijas, {actual} balances de fuentes servidos. No sumar los recuentos."],
  'workspace.ws_boundary_current': ["Full-resolution check current; {count} unresolved disagreements remain excluded.", "Comprobación de resolución completa vigente; se excluyen {count} desacuerdos sin resolver."],
  'workspace.ws_boundary_stale': ["Full-resolution check stale or unavailable. Stored placements are unresolved.", "Comprobación de resolución completa obsoleta o no disponible. Las asignaciones guardadas no están resueltas."],
  'workspace.ws_source': ["Watershed source ledger", "Balance de fuente de cuenca"],
  'workspace.ws_status_ready': ["Read", "Leída"],
  'workspace.ws_status_partial': ["Partial · exclusions remain", "Parcial · quedan exclusiones"],
  'workspace.ws_status_unavailable': ["Unavailable", "No disponible"],
  'workspace.ws_status_withheld': ["Withheld · GIS-16", "Retenida · GIS-16"],
  'workspace.ws_status_not_assigned': ["Not assigned", "Sin asignar"],
  'workspace.ws_status_unresolved': ["Unresolved", "Sin resolver"],
  'workspace.ws_method': ["Method", "Método"],
  'workspace.ws_method_point_in_polygon': ["Point in polygon", "Punto en polígono"],
  'workspace.ws_method_point_on_shape': ["Point on source shape", "Punto en geometría de origen"],
  'workspace.ws_method_stored_huc10': ["Stored HUC10", "HUC10 guardado"],
  'workspace.ws_method_not_assigned': ["Not assigned", "Sin asignar"],
  'workspace.ws_scope_point_in_polygon': ["Not checked against the full-resolution boundary.", "No comprobado con el límite de resolución completa."],
  'workspace.ws_scope_point_on_shape': ["Uses the stored ingest point on the source shape, not clipped area; no full-resolution check.", "Usa el punto de ingestión guardado en la geometría, no el área recortada; sin comprobación de resolución completa."],
  'workspace.ws_scope_stored_huc10': ["Uses the original stored HUC10 only when the full-resolution check is current and consistent.", "Usa el HUC10 original solo si la comprobación de resolución completa está vigente y concuerda."],
  'workspace.ws_scope_not_assigned': ["Aquifers are not assigned to a HUC10 by point.", "Los acuíferos no se asignan a un HUC10 por punto."],
  'workspace.ws_source_total': ["Source-wide rows", "Registros de toda la fuente"],
  'workspace.ws_inside': ["Permitted inside this HUC10", "Permitidos en este HUC10"],
  'workspace.ws_not_reported': ["Not reported", "No informado"],
  'workspace.ws_count_in_one': ["In one HUC10", "En un HUC10"],
  'workspace.ws_count_in_two': ["In overlapping HUC10s", "En HUC10 superpuestos"],
  'workspace.ws_count_in_none': ["Outside all", "Fuera de todos"],
  'workspace.ws_count_undetermined': ["Approximate / undetermined", "Aproximada / indeterminada"],
  'workspace.ws_count_no_location': ["No location", "Sin ubicación"],
  'workspace.ws_count_unresolved': ["Unresolved identity or placement", "Identidad o ubicación sin resolver"],
  'workspace.ws_count_withheld': ["Withheld, source-wide", "Retenidos, toda la fuente"],
  'workspace.ws_ledger_note': ["Source-wide ledger, not this watershed. Outside, withheld, unknown and approximate records do not enter this answer.", "Balance de toda la fuente, no de esta cuenca. Los registros externos, retenidos, desconocidos y aproximados no entran en esta respuesta."],
  'workspace.ws_mona': ["{count} approximate Mayagüez alert stand-ins at Mona/Monito are excluded from membership.", "Se excluyen {count} puntos sustitutos aproximados de alertas de Mayagüez en Mona/Monito."],
  'workspace.ws_classes_unverified': ['Class counts are unavailable or do not match the map registry; selection is not inferred.', 'Los recuentos por clase no están disponibles o no coinciden con el registro del mapa; no se infiere selección.'],
  'workspace.ws_classes': ["Record classes inside", "Clases de registros dentro"],
  'workspace.ws_class_note': ["The server and map use a shared static class table. Counts are for permitted source records, not current map filters.", "El servidor y el mapa usan una tabla de clases estática compartida. Los recuentos son de registros permitidos, no de los filtros actuales."],
  'workspace.ws_no_records': ["No permitted records reported inside.", "No se informaron registros permitidos dentro."],
  'workspace.ws_records': ["Permitted record identities", "Identidades de registros permitidos"],
  'workspace.ws_selection_scope': ["Only a matching, visible canonical map record and class can be selected.", "Solo se puede seleccionar un registro y clase canónicos coincidentes y visibles del mapa."],
  'workspace.ws_also_in': ["Also inside", "También dentro de"],
  'workspace.ws_select': ["Select and locate record", "Seleccionar y localizar registro"],
  'workspace.ws_inputs': ["Exact source files and SHA-256", "Archivos exactos de origen y SHA-256"],
  'workspace.legend_compact': ['Map legend', 'Leyenda del mapa'],
  'workspace.legend_other_visible': ['Other visible layers', 'Otras capas visibles'],
  'panel.layers': ['Layers', 'Capas'],
  'panel.filters': ['Filters', 'Filtros'],
  'panel.tools': ['Spatial tools', 'Herramientas espaciales'],
  'panel.analytics': ['Analytics', 'Análisis'],
  'panel.timeline': ['Timeline', 'Línea de tiempo'],
  'panel.inspector': ['Inspector', 'Inspector'],
  'panel.sources': ['Data sources', 'Fuentes de datos'],
  'panel.views': ['Saved views', 'Vistas guardadas'],
  'dock.left': ['Left', 'Izquierda'],
  'dock.right': ['Right', 'Derecha'],
  'dock.bottom': ['Bottom', 'Abajo'],
}

const LANGUAGES = ['en', 'es-PR']

/** `{ en: { key: text }, 'es-PR': { key: text } }` */
export const MESSAGES = Object.fromEntries(LANGUAGES.map((lang, index) => [
  lang, Object.fromEntries(Object.entries(TEXTS).map(([key, pair]) => [key, pair[index]])),
]))

/** The workspace speaks the language of the page: Spanish for `es…`, English for everything else. */
export function pageLanguage() {
  const lang = typeof document === 'undefined' ? '' : document.documentElement.lang
  return lang.toLowerCase().startsWith('es') ? 'es-PR' : 'en'
}

const numbers = Object.fromEntries(LANGUAGES.map((lang) => [lang, new Intl.NumberFormat(lang)]))
const plurals = Object.fromEntries(LANGUAGES.map((lang) => [lang, new Intl.PluralRules(lang)]))

/** The text of a key in the page's language. A key without a text is shown as it is, so that it is noticed. */
export function t(key, vars = {}, lang = pageLanguage()) {
  if (!Object.hasOwn(MESSAGES[lang], key)) return key
  const entry = MESSAGES[lang][key]
  const text = typeof entry === 'string' ? entry : entry[plurals[lang].select(vars.count)] ?? entry.other
  return text.replace(/\{(\w+)\}/g, (whole, name) => {
    const value = vars[name]
    if (value === undefined || value === null) return whole
    return typeof value === 'number' ? numbers[lang].format(value) : String(value)
  })
}

/** Names out of a link or a file, for a text. Anybody can write a link, so it shows three at most and cuts the long ones. */
export function namesText(names) {
  const shown = names.slice(0, 3).map((name) => (name.length > 40 ? `${name.slice(0, 40)}…` : name))
  return [...shown, ...(names.length > 3 ? ['…'] : [])].join(', ')
}

/**
 * Why a layer cannot be shown, in words. The layer runtime gives codes: `network`, `not_drawn`, `http_503`. Anything
 * else is a sentence already, from the manifest, and stays as the server wrote it.
 */
export function reasonText(reason, lang = pageLanguage()) {
  const [, status] = /^http_(\d+)$/.exec(reason) ?? []
  const key = `reason.${status ? 'http' : reason}`
  return Object.hasOwn(MESSAGES[lang], key) ? t(key, { status }, lang) : reason
}

function onLanguageChange(listener) {
  const observer = new MutationObserver(listener)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] })
  return () => observer.disconnect()
}

/** `{ lang, t }` for components; they draw again when the page changes its language. */
export function useWorkspaceMessages() {
  const lang = useSyncExternalStore(onLanguageChange, pageLanguage)
  return useMemo(() => ({ lang, t: (key, vars) => t(key, vars, lang) }), [lang])
}
