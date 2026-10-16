"""Generate compact map and municipality references from public IBGE data."""
import json
import math
import unicodedata
from pathlib import Path
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / 'web/src/shared/geography'
SOURCES = {
    'cities': 'https://servicodados.ibge.gov.br/api/v1/localidades/municipios',
    'states': 'https://servicodados.ibge.gov.br/api/v1/localidades/estados',
    'map': 'https://servicodados.ibge.gov.br/api/v3/malhas/paises/BR?intrarregiao=UF&formato=application/vnd.geo%2Bjson&qualidade=minima',
}

def load(name):
    local = Path('/tmp/lince-ibge-' + name + '.json')
    return json.loads(local.read_text()) if local.exists() else json.load(urlopen(SOURCES[name], timeout=45))

def simplify(points, tolerance=0.35):
    if len(points) < 3:
        return points
    start, end = points[0], points[-1]
    dx, dy = end[0] - start[0], end[1] - start[1]
    length = math.hypot(dx, dy)
    distances = [abs(dy * point[0] - dx * point[1] + end[0] * start[1] - end[1] * start[0]) / length
                 if length else math.dist(start, point) for point in points[1:-1]]
    maximum = max(distances, default=0)
    if maximum <= tolerance:
        return [start, end]
    index = distances.index(maximum) + 1
    return simplify(points[:index + 1], tolerance)[:-1] + simplify(points[index:], tolerance)

states = load('states')
by_id = {str(state['id']): state for state in states}
paths = []
for feature in load('map')['features']:
    state = by_id[str(feature['properties']['codarea'])]
    geometry = feature['geometry']
    polygons = [geometry['coordinates']] if geometry['type'] == 'Polygon' else geometry['coordinates']
    path = []
    for polygon in polygons:
        for ring in polygon:
            points = simplify([((lon + 74) * 12, (6 - lat) * 12) for lon, lat in ring])
            if len(points) < 4:
                continue
            path.append('M' + 'L'.join(f'{x:.1f},{y:.1f}' for x, y in points) + 'Z')
    paths.append({'code': state['sigla'], 'name': state['nome'], 'path': ''.join(path)})

cities = {}
for city in load('cities'):
    state = by_id[str(city['id'])[:2]]
    key = ''.join(letter for letter in unicodedata.normalize('NFD', city['nome'].lower()) if not unicodedata.combining(letter))
    cities.setdefault(key, []).append(state['sigla'])
OUTPUT.mkdir(parents=True, exist_ok=True)
(OUTPUT / 'brazil-states.json').write_text(json.dumps({'states': paths, 'source': SOURCES['map']}, ensure_ascii=False, separators=(',', ':')) + '\n')
(OUTPUT / 'brazil-cities.json').write_text(json.dumps(cities, ensure_ascii=False, separators=(',', ':')) + '\n')
print(f'Generated {len(paths)} state geometries and {len(cities)} municipality names from IBGE.')
