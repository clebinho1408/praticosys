#!/bin/sh
# Gera um zip com o codigo-fonte do PráticoSys (sem node_modules, dist, .git, .env e imagens grandes).
set -e
cd /app
rm -f praticosys-source.zip
zip -rq praticosys-source.zip \
  artifacts/praticosys/src \
  artifacts/praticosys/index.html \
  artifacts/praticosys/package.json \
  artifacts/praticosys/components.json \
  artifacts/praticosys/tsconfig.json \
  artifacts/praticosys/vite.config.ts \
  artifacts/praticosys/public/favicon.svg \
  artifacts/praticosys/public/opengraph.jpg \
  artifacts/praticosys/public/robots.txt \
  artifacts/praticosys/public/_redirects \
  db functions lib scripts src tests \
  index.html server.ts package.json package-lock.json \
  tsconfig.json tsconfig.base.json vite.config.ts wrangler.toml metadata.json \
  .shardcloud .env.example .gitignore .npmrc .github
ls -lh praticosys-source.zip
unzip -l praticosys-source.zip | tail -2
