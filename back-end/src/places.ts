export interface GeoPoint {
  lat: number
  lng: number
}

export interface KnownPlace {
  aliases: string[]
  coordinates: GeoPoint
  id: string
  label: string
}

function georgiaCity(name: string, lat: number, lng: number, aliases: string[] = []): KnownPlace {
  const city = normalizeSearchValue(name)
  return {
    aliases: [city, `${city} ga`, `${city} georgia`, ...aliases],
    coordinates: { lat, lng },
    id: `${city.replaceAll(' ', '-')}-ga`,
    label: `${name}, GA`,
  }
}

export const knownPlaces: KnownPlace[] = [
  georgiaCity('Alpharetta', 34.0754, -84.2941),
  georgiaCity('Athens', 33.9519, -83.3576, ['athens clarke']),
  georgiaCity('Atlanta', 33.749, -84.388, ['metro atlanta', 'atl']),
  georgiaCity('Brookhaven', 33.8631, -84.3375),
  georgiaCity('Canton', 34.2472, -84.4907),
  georgiaCity('Cumming', 34.2061, -84.1338),
  georgiaCity('Decatur', 33.7748, -84.2963),
  georgiaCity('Duluth', 34.0029, -84.1446),
  georgiaCity('Dunwoody', 33.9414, -84.3127),
  georgiaCity('Gainesville', 34.2901, -83.8291),
  georgiaCity('Johns Creek', 34.0327, -84.2038, ['john s creek']),
  georgiaCity('Kennesaw', 34.0272, -84.6171),
  georgiaCity('Lawrenceville', 33.9562, -83.9879, ['gwinnett', 'gwinnett county']),
  georgiaCity('Marietta', 33.9526, -84.5499, ['cobb county']),
  georgiaCity('Milton', 34.1443, -84.3142),
  georgiaCity('Norcross', 33.9412, -84.2135),
  georgiaCity('Peachtree Corners', 33.9672, -84.2323),
  georgiaCity('Roswell', 34.0232, -84.3616),
  georgiaCity('Sandy Springs', 33.9315, -84.3689),
  georgiaCity('Savannah', 32.0809, -81.0912),
  georgiaCity('Sugar Hill', 34.086, -84.034),
  georgiaCity('Suwanee', 34.0511, -84.0659),
  georgiaCity('Woodstock', 34.1031, -84.513),
]

function normalizeSearchValue(value: string) {
  return value
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, ' ')
    .trim()
}

function toRadians(value: number) {
  return value * (Math.PI / 180)
}

export function getDistanceMiles(origin: GeoPoint, target: GeoPoint) {
  const earthRadiusMiles = 3958.8
  const latDelta = toRadians(target.lat - origin.lat)
  const lngDelta = toRadians(target.lng - origin.lng)
  const originLat = toRadians(origin.lat)
  const targetLat = toRadians(target.lat)

  const a = Math.sin(latDelta / 2) ** 2
    + Math.cos(originLat) * Math.cos(targetLat) * Math.sin(lngDelta / 2) ** 2
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))

  return earthRadiusMiles * c
}

export function findKnownPlace(query: string, withinText = false) {
  const normalizedQuery = normalizeSearchValue(query)

  if (!normalizedQuery)
    return null

  const exact = knownPlaces.find(place => place.aliases.includes(normalizedQuery))
  if (exact || !withinText)
    return exact ?? null

  const text = ` ${normalizedQuery} `
  const prefix = knownPlaces.find(place => place.aliases.some(alias => text.startsWith(` ${alias} `)))
  return prefix ?? knownPlaces.find(place => place.aliases.some(alias => text.includes(` ${alias} `))) ?? null
}

export function inferKnownPlaceFromText(...values: Array<string | undefined>) {
  for (const value of values) {
    const matchedPlace = findKnownPlace(value || '', true)

    if (matchedPlace) {
      return {
        coordinates: matchedPlace.coordinates,
        id: matchedPlace.id,
        label: matchedPlace.label,
        sourceText: (value || '').trim(),
      }
    }
  }

  return null
}
