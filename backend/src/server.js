require('dotenv').config();
const express = require('express');
const cors = require('cors');
const { getPool } = require('./db');

const app = express();

// CORS
const origins = process.env.CORS_ORIGIN ? process.env.CORS_ORIGIN.split(',') : ['http://localhost:5173'];
app.use(cors({ origin: origins, credentials: true }));
app.use(express.json());

// ===== Helpers =====
function to2(v) { return Math.round((Number(v) + Number.EPSILON) * 100) / 100; }
function to4(v) { return Math.round((Number(v) + Number.EPSILON) * 10000) / 10000; }

// ==== Tablas de factores (rangos exactos de tus imágenes) ====
// 1) Frente del predio (m)
function factorPorFrente(frente){
  const v = Number(frente||0);
  if (v >= 8.0) return 1.00;
  if (v >= 7.0) return 0.95;
  if (v >= 6.0) return 0.90;
  if (v >= 5.0) return 0.85;
  if (v >= 4.0) return 0.80;
  return 0.80; // <4.00 mantenemos 0.80 salvo que definan otra fila
}

// 2) Fondo del terreno (m)
function factorPorFondo(fondo){
  const v = Number(fondo||0);
  if (v <= 40.00) return 1.00;
  if (v <= 45.00) return 0.95;
  if (v <= 50.00) return 0.90;
  if (v <= 55.00) return 0.85;
  if (v <= 60.00) return 0.80;
  if (v <= 65.00) return 0.75;
  if (v <= 70.00) return 0.70;
  return 0.65; // > 70
}

// 3) Extensión (área m2)
function factorPorExtension(area){
  const a = Number(area||0);
  if (a <= 600.00) return 1.00;
  if (a <= 1200.00) return 0.97;
  if (a <= 1600.00) return 0.94;
  if (a <= 2000.00) return 0.91;
  if (a <= 2400.00) return 0.88;
  if (a <= 2800.00) return 0.85;
  if (a <= 3200.00) return 0.82;
  if (a <= 3600.00) return 0.79;
  if (a <= 4000.00) return 0.76;
  if (a <= 4400.00) return 0.73;
  return 0.70; // > 4400
}

// 4) Forma (geometría)
function factorPorForma(forma){
  switch(String(forma||'').toUpperCase()){
    case 'REGULAR': return 1.00;
    case 'IRREGULAR': return 0.90;
    case 'MUY_IRREGULAR': return 0.85;
    case 'TRIANGULO_DELTA': return 0.80;
    case 'TRIANGULO_NABLA': return 0.50;
    default: return 1.00;
  }
}

// 5) Pendiente (%)
function factorPorPendiente(pct){
  const p = Number(pct||0);
  if (p <= 5.0) return 1.00;
  if (p <= 10.0) return 0.90;
  if (p <= 30.0) return 0.80;
  return 0.25; // 30.1 en adelante
}

// 6) Sobre/bajo nivel (desnivel m)
function factorPorNivel(desnivel_m, posicion){ // posicion: 'SOBRE' | 'BAJO'
  const d = Number(desnivel_m||0);
  const pos = String(posicion||'SOBRE').toUpperCase();
  if (d <= 1.00) return 1.00;
  const tabla = [
    { max: 2.00, sobre: 0.92, bajo: 0.90 },
    { max: 3.00, sobre: 0.86, bajo: 0.82 },
    { max: 4.00, sobre: 0.82, bajo: 0.78 },
    { max: 5.00, sobre: 0.77, bajo: 0.71 },
    { max: 6.00, sobre: 0.74, bajo: 0.67 },
    { max: 7.00, sobre: 0.71, bajo: 0.65 },
    { max: 8.00, sobre: 0.69, bajo: 0.62 },
    { max: 9.00, sobre: 0.67, bajo: 0.60 },
  ];
  for (const row of tabla){
    if (d <= row.max) return pos === 'BAJO' ? row.bajo : row.sobre;
  }
  return pos === 'BAJO' ? 0.46 : 0.65; // > 9.00
}

// Ubicación respecto a manzana (no interior)
function factorUbicacionNoInterior(ubic, uso){
  if (ubic === 'MEDIAL_CUADRA') return 1.0;
  if (ubic === 'ESQUINA') return (uso === 'COMERCIAL') ? 1.2 : 1.1;
  return 1.0;
}

// ====== Interior de manzana: LOOKUP EXACTO (sin interpolación) ======
async function obtenerFactorInteriorExacto(distancia, fondo){
  const pool = getPool();
  const T = 'factor_interior_matriz';
  const [[row]] = await pool.query(
    `SELECT factor FROM ${T} WHERE distancia_m = ? AND fondo_m = ?`,
    [to2(distancia), to2(fondo)]
  );
  if (!row) {
    // Ayuda: ¿qué distancias hay para ese fondo?
    const [dists] = await pool.query(`SELECT distancia_m FROM ${T} WHERE fondo_m = ? ORDER BY distancia_m`, [to2(fondo)]);
    const opciones = dists.map(r=>Number(r.distancia_m)).join(', ') || '(sin valores para ese fondo)';
    throw new Error(`No hay factor definido para fondo=${fondo} y distancia=${distancia}. Valores permitidos de distancia para ese fondo: ${opciones}`);
  }
  return Number(row.factor);
}

// ===== Rutas =====
app.get('/health', (req, res) => res.json({ ok: true }));

// Factor exacto de interior (validación estricta)
app.get('/api/factores-interior', async (req, res) => {
  try {
    const distancia = Number(req.query.distancia);
    const fondo = Number(req.query.fondo);
    if (!Number.isFinite(distancia) || !Number.isFinite(fondo)) return res.status(400).json({ error: 'Params inválidos' });
    const f = await obtenerFactorInteriorExacto(distancia, fondo);
    res.json({ factor: f });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// Vista previa con todas las tablas
app.post('/api/preview-factores', async (req, res) => {
  try {
    const {
      ubicacion_manzana, uso,
      distancia_frente_via_publica, fondo_lote,
      frente_m, area_m2, forma, pendiente_pct, nivel_posicion, desnivel_m,
    } = req.body || {};

    let fUb = factorUbicacionNoInterior(ubicacion_manzana, uso);
    if (ubicacion_manzana === 'LOTE_INTERIOR') {
      fUb = await obtenerFactorInteriorExacto(Number(distancia_frente_via_publica), Number(fondo_lote));
    }
    const fFrente = factorPorFrente(frente_m);
    const fFondo  = factorPorFondo(fondo_lote);
    const fExt    = factorPorExtension(area_m2);
    const fForma  = factorPorForma(forma);
    const fPend   = factorPorPendiente(pendiente_pct);
    const fNivel  = factorPorNivel(desnivel_m, nivel_posicion);

    // Para evitar doble conteo si es interior: deja frente/fondo pero puedes anularlos si deseas.
    const total = to4(fUb * fFrente * fFondo * fExt * fForma * fPend * fNivel);

    res.json({
      factor_ubicacion: to2(fUb),
      factor_frente: to2(fFrente),
      factor_fondo: to2(fFondo),
      factor_extension: to2(fExt),
      factor_forma: to2(fForma),
      factor_pendiente: to2(fPend),
      factor_nivel: to2(fNivel),
      factor_total: total
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: e.message || 'Error en preview' });
  }
});

app.get('/api/terrenos', async (req, res) => {
  try {
    const [rows] = await getPool().query('SELECT * FROM terrenos ORDER BY id DESC');
    res.json(rows);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Error al listar' });
  }
});

app.post('/api/terrenos', async (req, res) => {
  try {
    const {
      nombre,
      ubicacion_manzana,
      uso,
      distancia_frente_via_publica,
      fondo_lote,
      frente_m,
      area_m2,
      forma,
      pendiente_pct,
      nivel_posicion, // 'SOBRE' | 'BAJO'
      desnivel_m,
    } = req.body || {};

    if (!nombre) return res.status(400).json({ error: 'nombre requerido' });
    const VALS_UB = ['MEDIAL_CUADRA', 'ESQUINA', 'LOTE_INTERIOR'];
    if (!VALS_UB.includes(ubicacion_manzana)) return res.status(400).json({ error: 'ubicacion_manzana inválida' });
    if (ubicacion_manzana === 'ESQUINA' && !['RESIDENCIAL','COMERCIAL'].includes(uso)) return res.status(400).json({ error: 'uso inválido para ESQUINA' });

    // Calcular factores
    let fUb = factorUbicacionNoInterior(ubicacion_manzana, uso);
    let fInterior = null;
    if (ubicacion_manzana === 'LOTE_INTERIOR') {
      fInterior = await obtenerFactorInteriorExacto(Number(distancia_frente_via_publica), Number(fondo_lote));
      fUb = fInterior;
    }
    const fFrente = factorPorFrente(frente_m);
    const fFondo  = factorPorFondo(fondo_lote);
    const fExt    = factorPorExtension(area_m2);
    const fForma  = factorPorForma(forma);
    const fPend   = factorPorPendiente(pendiente_pct);
    const fNivel  = factorPorNivel(desnivel_m, nivel_posicion);

    const total = to4(
      Number(fUb) * Number(fFrente) * Number(fFondo) *
      Number(fExt) * Number(fForma) * Number(fPend) * Number(fNivel)
    );

    const payload = [
      nombre,
      ubicacion_manzana,
      uso || null,
      to2(distancia_frente_via_publica),
      to2(fondo_lote),
      to2(frente_m),
      to2(area_m2),
      (forma || null),
      to2(pendiente_pct),
      (nivel_posicion || null),
      to2(desnivel_m),
      to2(fFrente),
      to2(fFondo),
      to2(fExt),
      to2(fForma),
      to2(fPend),
      to2(fNivel),
      fInterior,            // factor_interior
      to2(fUb),
      total,
    ];

    const [result] = await getPool().query(
      `INSERT INTO terrenos (
        nombre, ubicacion_manzana, uso,
        distancia_frente_via_publica, fondo_lote,
        frente_m, area_m2, forma, pendiente_pct, nivel_posicion, desnivel_m,
        factor_frente, factor_fondo, factor_extension, factor_forma, factor_pendiente, factor_nivel,
        factor_interior, factor_ubicacion, factor_total
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      payload
    );

    const [rows] = await getPool().query('SELECT * FROM terrenos WHERE id = ?', [result.insertId]);
    res.status(201).json(rows[0]);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: e.message || 'Error al crear' });
  }
});

const PORT = Number(process.env.PORT || 3001);
app.listen(PORT, async () => {
  console.log(`API lista en http://localhost:${PORT}`);
});