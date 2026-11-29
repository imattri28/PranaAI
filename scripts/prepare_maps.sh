#!/bin/sh
# Prepare offline map data for Jammu & Kashmir from OpenStreetMap (ODbL; © OpenStreetMap contributors).
#
#   sh scripts/prepare_maps.sh            # first time, or to refresh
#
# Produces (all gitignored):
#   osrm-data/region.osrm*                road graph for the `osrm` service (car profile)
#   map-data/jk.pmtiles                   offline vector basemap served by the web container at /maps/jk.pmtiles
#   map-data/jk-hospitals.geojsonseq      hospitals mapped in OpenStreetMap (for `prana.cli import-osm-hospitals`)
#   map-data/jk-districts.geojsonseq      district boundaries used to place those hospitals in a district
# Needs Docker and ~600 MB of disk. Takes a few minutes.
set -eu

ROOT=$(cd "$(dirname "$0")/.." && pwd)
cd "$ROOT"
mkdir -p osrm-data map-data
# Git Bash on Windows rewrites /data-style paths; this keeps container paths intact.
export MSYS_NO_PATHCONV=1
HOSTDIR=$( (pwd -W 2>/dev/null) || pwd )

OSMIUM="docker run --rm -v $HOSTDIR/osrm-data:/data -v $HOSTDIR/map-data:/out iboates/osmium:latest"
OSRM_IMAGE=ghcr.io/project-osrm/osrm-backend:v5.27.1
PMTILES_IMAGE=protomaps/go-pmtiles:v1.31.2
# J&K (and a margin so routes near the edges resolve). Hospitals are additionally filtered to J&K districts.
BBOX=73.3,32.2,77.0,35.2
SOURCE=https://download.geofabrik.de/asia/india/northern-zone-latest.osm.pbf

echo "1/6 Downloading the northern India extract (Geofabrik, ~230 MB)"
curl -fL --retry 3 -o osrm-data/northern-zone.osm.pbf "$SOURCE"

echo "2/6 Clipping to the J&K bounding box"
$OSMIUM extract -b "$BBOX" -s complete_ways /data/northern-zone.osm.pbf -o /data/region.osm.pbf --overwrite

echo "3/6 Building the road graph (OSRM, car profile)"
docker run --rm -v "$HOSTDIR/osrm-data:/data" $OSRM_IMAGE osrm-extract -p /opt/car.lua /data/region.osm.pbf
docker run --rm -v "$HOSTDIR/osrm-data:/data" $OSRM_IMAGE osrm-partition /data/region.osrm
docker run --rm -v "$HOSTDIR/osrm-data:/data" $OSRM_IMAGE osrm-customize /data/region.osrm

echo "4/6 Extracting hospitals mapped in OpenStreetMap"
$OSMIUM tags-filter /data/region.osm.pbf nwr/amenity=hospital nwr/healthcare=hospital -o /data/hospitals.osm.pbf --overwrite
$OSMIUM export /data/hospitals.osm.pbf -f geojsonseq --add-unique-id=type_id -o /out/jk-hospitals.geojsonseq --overwrite

echo "5/6 Extracting district boundaries"
$OSMIUM tags-filter /data/northern-zone.osm.pbf r/boundary=administrative -o /data/admin.osm.pbf --overwrite
$OSMIUM export /data/admin.osm.pbf -f geojsonseq --geometry-types=polygon --add-unique-id=type_id \
  -o /out/jk-districts.geojsonseq --overwrite

echo "6/6 Downloading the offline basemap for J&K (Protomaps, zoom 0-14, ~60 MB)"
BUILD=$(curl -fsS https://build-metadata.protomaps.dev/builds.json | sed -n 's/.*"key": *"\([0-9]*\.pmtiles\)".*/\1/p' | tail -1)
if [ -z "$BUILD" ]; then
  BUILD=$(curl -fsS https://build-metadata.protomaps.dev/builds.json | grep -o '[0-9]\{8\}\.pmtiles' | tail -1)
fi
docker run --rm -v "$HOSTDIR/map-data:/out" $PMTILES_IMAGE extract "https://build.protomaps.com/$BUILD" /out/jk.pmtiles \
  --bbox="$BBOX" --maxzoom=14

echo "Done. Next:"
echo "  docker compose up -d osrm prana-frontend"
echo "  docker compose exec prana-backend python -m prana.cli import-osm-hospitals"
