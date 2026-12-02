import { Plus, Trash2 } from 'lucide-react'
import { Input } from './ui.jsx'

const FLOOR_PRESETS = [
  'Basement',
  'Ground Floor',
  'Mezzanine',
  '2nd Floor',
  '3rd Floor',
  '4th Floor',
  'Roof Deck',
]

const blank = () => ({ floor_level: '', area: '' })

const parseArea = (value) => {
  const number = Number(String(value ?? '').replace(/[,\s]/g, ''))
  return Number.isFinite(number) && number >= 0 ? number : 0
}

const areaText = (value) => value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export default function BuildingFloors({ floors, legacyTotal, maxArea, onChange, error }) {
  const rows = Array.isArray(floors) && floors.length ? floors : []
  const limit = Number(maxArea) > 0 ? Number(maxArea) : 0

  const update = (index, key, value) =>
    onChange(rows.map((row, position) => (position === index ? { ...row, [key]: value } : row)))

  const add = () => {
    const nextDefault = rows.length === 0 ? 'Ground Floor' : ''
    onChange([...rows, { floor_level: nextDefault, area: '' }])
  }

  const remove = (index) => onChange(rows.filter((_, position) => position !== index))

  const hasFloorEntries = rows.some((row) => String(row.floor_level || '').trim() !== '' || String(row.area ?? '').trim() !== '')
  const summed = rows.reduce((sum, row) => sum + parseArea(row.area), 0)
  const displayTotal = hasFloorEntries
    ? summed.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : legacyTotal !== null && legacyTotal !== undefined && legacyTotal !== ''
      ? Number(legacyTotal).toLocaleString('en-US', { minimumFractioRnDigits: 2, maximumFractionDigits: 2 })
      : '0.00'
  // The land is the ceiling: neither a single floor nor the total may pass it.
  const overLimit = limit > 0 && hasFloorEntries && summed > limit

  return (
    <div className="space-y-3">
      {rows.length > 0 ? (
        <div className="space-y-2">
          {rows.map((row, index) => (
            <div
              key={index}
              className="grid gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-2.5 sm:grid-cols-[minmax(0,1fr)_160px_36px]"
            >
              <label className="block">
                <span className="mb-1 block text-[11.5px] font-medium text-[var(--ink-3)]">Floor Level</span>
                <Input
                  list="lc-floor-levels"
                  value={row.floor_level || ''}
                  onChange={(event) => update(index, 'floor_level', event.target.value)}
                  placeholder="e.g. Ground Floor"
                  aria-label={`Floor level ${index + 1}`}
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-[11.5px] font-medium text-[var(--ink-3)]">Floor Area (sq. m.)</span>
                <Input
                  inputMode="decimal"
                  value={row.area ?? ''}
                  onChange={(event) => update(index, 'area', event.target.value)}
                  placeholder="0.00"
                  className="text-right tabular-nums"
                  invalid={limit > 0 && parseArea(row.area) > limit}
                  aria-label={`Floor area ${index + 1}`}
                />
              </label>
              <button
                type="button"
                className="icon-btn self-end text-[var(--danger)]"
                onClick={() => remove(index)}
                aria-label={`Remove floor row ${index + 1}`}
                title="Remove this floor"
              >
                <Trash2 size={15} />
              </button>
            </div>
          ))}
        </div>
      ) : null}

      <datalist id="lc-floor-levels">
        {FLOOR_PRESETS.map((preset) => (
          <option key={preset} value={preset} />
        ))}
      </datalist>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <button type="button" className="btn btn-secondary btn-sm" onClick={add}>
          <Plus size={13} /> Add Floor
        </button>
        <div className="flex flex-col items-end gap-1">
          <div className="flex items-center gap-2">
            <label htmlFor="total_building_area" className="text-[12.5px] font-medium text-[var(--ink-2)]">
              Total Building Area (sq. m.)
            </label>
            <Input
              id="total_building_area"
              value={displayTotal}
              readOnly
              aria-readonly="true"
              invalid={overLimit}
              className="w-36 bg-[var(--surface-2)] text-right font-semibold tabular-nums"
            />
          </div>
          {overLimit ? (
            <p className="field-error text-right">
              This is more than the {areaText(limit)} sq. m. land area. Lower the floor areas so the total fits the
              land.
            </p>
          ) : limit > 0 ? (
            <p className="text-right text-[11.5px] text-[var(--ink-3)]">
              Cannot be more than the land area ({areaText(limit)} sq. m.).
            </p>
          ) : null}
        </div>
      </div>

      {error ? <p className="field-error">{error}</p> : null}
    </div>
  )
}
