#!/usr/bin/env bash
# Corre la simulación y las pruebas *-mysql contra la base de PRUEBA y deja un resumen en $SIM_OUT/resumen.md.
# Uso: bash scripts/sim/run-suite.sh [--solo-modulos]   (con las variables de scripts/sim/sim.env)
set -u
cd "$(dirname "$0")/../.."
case "${DB_NAME:-}" in shocos_zenith|"") echo "::error::DB_NAME inválido: el simulador nunca usa la base de producción"; exit 1;; esac
OUT=${SIM_OUT:-sim-out}; mkdir -p "$OUT"
SUMMARY="$OUT/resumen.md"
files=(scripts/test-*-mysql.ts)
# Primero la simulación completa (base limpia), luego las pruebas por módulo.
[ "${1:-}" = "--solo-modulos" ] || files=(scripts/sim/simulacion-trujillo.ts scripts/sim/dia-normal.ts scripts/sim/al-limite.ts "${files[@]}")
echo "| Prueba | PASS | FAIL | Estado |" > "$SUMMARY"; echo "|---|---|---|---|" >> "$SUMMARY"
total_fail=0
for f in "${files[@]}"; do
  name=$(basename "$f" .ts)
  timeout 900 npx tsx "$f" > "$OUT/$name.log" 2>&1; code=$?
  p=$(grep -c '\[PASS\]' "$OUT/$name.log"); fl=$(grep -c '\[FAIL\]' "$OUT/$name.log")
  if [ $code -eq 0 ] && [ "$fl" -eq 0 ]; then st="✅"; else st="❌"; total_fail=$((total_fail+1)); fi
  echo "| $name | $p | $fl | $st |" >> "$SUMMARY"
  echo "$st $name  PASS=$p FAIL=$fl"
done
echo "" >> "$SUMMARY"; echo "Pruebas con fallas: $total_fail de ${#files[@]}" >> "$SUMMARY"
[ $total_fail -eq 0 ]
