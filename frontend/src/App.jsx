import { useEffect, useMemo, useRef, useState } from 'react'
import axios from 'axios'

const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || 'http://localhost:3001',
  timeout: 8000,
})

const to2 = (v) => {
  const n = Number(String(v).replace(',', '.'))
  if (Number.isNaN(n)) return ''
  return (Math.round((n + Number.EPSILON) * 100) / 100).toFixed(2)
}
const toNum = (v) => {
  if (v === '' || v == null) return 0
  const n = Number(String(v).replace(',', '.'))
  return Number.isNaN(n) ? 0 : n
}

function calcUbicNoInterior(ubic, uso) {
  if (ubic === 'MEDIAL_CUADRA') return 1.0
  if (ubic === 'ESQUINA') return uso === 'COMERCIAL' ? 1.2 : 1.1
  return 1.0
}

export default function App() {
  const [form, setForm] = useState({
    nombre: '',
    ubicacion_manzana: 'MEDIAL_CUADRA',
    uso: 'RESIDENCIAL',
    distancia_frente_via_publica: '0.00',
    fondo_lote: '0.00',
    frente_m: '8.00',
    area_m2: '0.00',
    forma: 'REGULAR',
    pendiente_pct: '0.00',
    nivel_posicion: 'SOBRE',
    desnivel_m: '0.00',
  })

  const [lista, setLista] = useState([])
  const [fTabla, setFTabla] = useState(null)      // factor interior exacto
  const [preview, setPreview] = useState(null)    // desglose backend
  const [errPreview, setErrPreview] = useState(null)

  const isInterior = form.ubicacion_manzana === 'LOTE_INTERIOR'

  // ---------- Helpers UI ----------
  const ch = (e) => {
    const { name, value } = e.target
    setForm((s) => ({ ...s, [name]: value }))
  }
  const ch2 = (e) => {
    const { name, value } = e.target
    setForm((s) => ({ ...s, [name]: to2(value) }))
  }

  async function guardar(e) {
    e.preventDefault()
    const payload = {
      ...form,
      distancia_frente_via_publica: to2(form.distancia_frente_via_publica),
      fondo_lote: to2(form.fondo_lote),
      frente_m: to2(form.frente_m),
      area_m2: to2(form.area_m2),
      pendiente_pct: to2(form.pendiente_pct),
      desnivel_m: to2(form.desnivel_m),
    }
    const { data } = await api.post('/api/terrenos', payload)
    setLista((s) => [data, ...s])
    alert('Guardado')
  }

  async function cargar() {
    const { data } = await api.get('/api/terrenos')
    setLista(data)
  }
  useEffect(() => { cargar() }, [])

  // ---------- PREVIEW: factor por interior (tabla exacta) ----------
  const interiorAbortRef = useRef(null)
  const interiorTimerRef = useRef(null)

  useEffect(() => {
    if (!isInterior) {
      setFTabla(null)
      return
    }
    // debounce 300ms
    clearTimeout(interiorTimerRef.current)
    interiorTimerRef.current = setTimeout(() => {
      const distancia = toNum(form.distancia_frente_via_publica)
      const fondo = toNum(form.fondo_lote)
      if (!Number.isFinite(distancia) || !Number.isFinite(fondo)) { setFTabla(null); return }

      if (interiorAbortRef.current) interiorAbortRef.current.abort()
      interiorAbortRef.current = new AbortController()

      api.get('/api/factores-interior', {
        params: { distancia, fondo },
        signal: interiorAbortRef.current.signal,
      })
        .then(({ data }) => setFTabla(Number(data.factor)))
        .catch((err) => {
          if (!axios.isCancel(err)) setFTabla(null)
        })
    }, 300)

    return () => {
      clearTimeout(interiorTimerRef.current)
      if (interiorAbortRef.current) interiorAbortRef.current.abort()
    }
  }, [isInterior, form.distancia_frente_via_publica, form.fondo_lote])

  // ---------- PREVIEW: desglose completo backend ----------
  const previewAbortRef = useRef(null)
  const previewTimerRef = useRef(null)

  const payloadPreview = useMemo(() => ({
    ...form,
    distancia_frente_via_publica: toNum(form.distancia_frente_via_publica),
    fondo_lote: toNum(form.fondo_lote),
    frente_m: toNum(form.frente_m),
    area_m2: toNum(form.area_m2),
    pendiente_pct: toNum(form.pendiente_pct),
    desnivel_m: toNum(form.desnivel_m),
  }), [form])

  useEffect(() => {
    // debounce 350ms
    clearTimeout(previewTimerRef.current)
    previewTimerRef.current = setTimeout(() => {
      if (previewAbortRef.current) previewAbortRef.current.abort()
      previewAbortRef.current = new AbortController()
      setErrPreview(null)

      api.post('/api/preview-factores', payloadPreview, {
        signal: previewAbortRef.current.signal,
      })
        .then(({ data }) => setPreview(data))
        .catch((err) => {
          if (!axios.isCancel(err)) {
            setPreview(null)
            setErrPreview(err?.response?.data?.error || err.message)
          }
        })
    }, 350)

    return () => {
      clearTimeout(previewTimerRef.current)
      if (previewAbortRef.current) previewAbortRef.current.abort()
    }
  }, [payloadPreview])

  const fUb = useMemo(() => {
    return isInterior ? (fTabla ?? 1.0) : calcUbicNoInterior(form.ubicacion_manzana, form.uso)
  }, [isInterior, fTabla, form.ubicacion_manzana, form.uso])

  return (
    <div className="container">
      <div className="card">
        <h1 style={{ marginTop: 0 }}>Características del Terreno</h1>
        <form onSubmit={guardar} className="grid">
          <div>
            <label>Nombre / Código</label>
            <input name="nombre" value={form.nombre} onChange={ch} required />
          </div>

          <div className="grid grid-2">
            <div>
              <label>Ubicación respecto manzana</label>
              <select name="ubicacion_manzana" value={form.ubicacion_manzana} onChange={ch}>
                <option value="MEDIAL_CUADRA">Medial cuadra</option>
                <option value="ESQUINA">Esquina</option>
                <option value="LOTE_INTERIOR">Lote interior</option>
              </select>
            </div>
            <div>
              <label>Uso (si Esquina)</label>
              <select name="uso" value={form.uso} onChange={ch} disabled={form.ubicacion_manzana !== 'ESQUINA'}>
                <option value="RESIDENCIAL">Residencial</option>
                <option value="COMERCIAL">Comercial</option>
              </select>
            </div>
          </div>

          <div className="grid grid-2">
            <div>
              <label>Distancia frente → vía pública (m)</label>
              <input type="text" inputMode="decimal" name="distancia_frente_via_publica" value={form.distancia_frente_via_publica} onChange={ch} onBlur={ch2} required />
            </div>
            <div>
              <label>Fondo del lote (m)</label>
              <input type="text" inputMode="decimal" name="fondo_lote" value={form.fondo_lote} onChange={ch} onBlur={ch2} required />
            </div>
          </div>

          <div className="grid grid-2">
            <div>
              <label>Frente del predio (m)</label>
              <input type="text" inputMode="decimal" name="frente_m" value={form.frente_m} onChange={ch} onBlur={ch2} required />
            </div>
            <div>
              <label>Área (m²)</label>
              <input type="text" inputMode="decimal" name="area_m2" value={form.area_m2} onChange={ch} onBlur={ch2} required />
            </div>
          </div>

          <div className="grid grid-2">
            <div>
              <label>Forma / Geometría</label>
              <select name="forma" value={form.forma} onChange={ch}>
                <option value="REGULAR">REGULAR</option>
                <option value="IRREGULAR">IRREGULAR</option>
                <option value="MUY_IRREGULAR">MUY IRREGULAR</option>
                <option value="TRIANGULO_DELTA">TRIÁNGULO DELTA</option>
                <option value="TRIANGULO_NABLA">TRIÁNGULO NABLA</option>
              </select>
            </div>
            <div>
              <label>Pendiente (%)</label>
              <input type="text" inputMode="decimal" name="pendiente_pct" value={form.pendiente_pct} onChange={ch} onBlur={ch2} required />
            </div>
          </div>

          <div className="grid grid-2">
            <div>
              <label>Posición respecto a la vía pública</label>
              <select name="nivel_posicion" value={form.nivel_posicion} onChange={ch}>
                <option value="SOBRE">SOBRE nivel</option>
                <option value="BAJO">BAJO nivel</option>
              </select>
            </div>
            <div>
              <label>Desnivel (m)</label>
              <input type="text" inputMode="decimal" name="desnivel_m" value={form.desnivel_m} onChange={ch} onBlur={ch2} required />
            </div>
          </div>

          <div className="grid grid-2" style={{ background: '#fafcff', padding: 12, borderRadius: 12, border: '1px dashed #cbd5e1' }}>
            <div>
              <strong>Ajuste por ubicación</strong>
              <div className="badge">
                {isInterior ? (fTabla != null ? fTabla.toFixed(2) : '—') : calcUbicNoInterior(form.ubicacion_manzana, form.uso).toFixed(2)}
              </div>
            </div>
            <div>
              <strong>Previsualización (backend)</strong>
              <div className="badge">{preview?.factor_total != null ? Number(preview.factor_total).toFixed(3) : '—'}</div>
            </div>
          </div>

          {errPreview && (
            <div style={{ marginTop: 8, color: '#dc2626', fontSize: 13 }}>
              {errPreview}
            </div>
          )}

          {preview && (
            <div className="grid grid-4" style={{ background: '#fff', padding: 12, borderRadius: 12 }}>
              <div><small>Frente</small><div className="badge">{Number(preview.factor_frente).toFixed(2)}</div></div>
              <div><small>Fondo</small><div className="badge">{Number(preview.factor_fondo).toFixed(2)}</div></div>
              <div><small>Extensión</small><div className="badge">{Number(preview.factor_extension).toFixed(2)}</div></div>
              <div><small>Forma</small><div className="badge">{Number(preview.factor_forma).toFixed(2)}</div></div>
              <div><small>Pendiente</small><div className="badge">{Number(preview.factor_pendiente).toFixed(2)}</div></div>
              <div><small>Sobre/Bajo nivel</small><div className="badge">{Number(preview.factor_nivel).toFixed(2)}</div></div>
              <div><small>Ubicación</small><div className="badge">{Number(preview.factor_ubicacion).toFixed(2)}</div></div>
              <div><small>Total</small><div className="badge">{Number(preview.factor_total).toFixed(3)}</div></div>
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button type="submit">Guardar</button>
          </div>
        </form>

        <hr style={{ margin: '24px 0' }} />
        <h2>Registros</h2>
        <div style={{ overflowX: 'auto' }}>
          <table className="table">
            <thead>
              <tr>
                <th>ID</th>
                <th>Nombre</th>
                <th>Ubicación</th>
                <th>Uso</th>
                <th style={{ textAlign: 'right' }}>Dist.Frente</th>
                <th style={{ textAlign: 'right' }}>Fondo</th>
                <th style={{ textAlign: 'right' }}>Frente (m)</th>
                <th style={{ textAlign: 'right' }}>Área (m²)</th>
                <th style={{ textAlign: 'right' }}>F.Ubic.</th>
                <th style={{ textAlign: 'right' }}>F.Total</th>
              </tr>
            </thead>
            <tbody>
              {lista.map((r) => (
                <tr key={r.id}>
                  <td>{r.id}</td>
                  <td>{r.nombre}</td>
                  <td>{r.ubicacion_manzana}</td>
                  <td>{r.uso || '-'}</td>
                  <td style={{ textAlign: 'right' }}>{Number(r.distancia_frente_via_publica).toFixed(2)}</td>
                  <td style={{ textAlign: 'right' }}>{Number(r.fondo_lote).toFixed(2)}</td>
                  <td style={{ textAlign: 'right' }}>{Number(r.frente_m).toFixed(2)}</td>
                  <td style={{ textAlign: 'right' }}>{Number(r.area_m2).toFixed(2)}</td>
                  <td style={{ textAlign: 'right' }}>{Number(r.factor_ubicacion).toFixed(2)}</td>
                  <td style={{ textAlign: 'right' }}>{Number(r.factor_total).toFixed(4)}</td>
                </tr>
              ))}
              {!lista.length && (
                <tr><td colSpan="10" style={{ textAlign: 'center', color: '#64748b' }}>Sin registros</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
