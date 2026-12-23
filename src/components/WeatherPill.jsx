const signed = (celsius) => `${Math.round(celsius)}°C`.replace('-', '−')

function windText({ windKt, windFrom, gustKt }) {
  if (windKt === null) return null
  if (windKt < 1) return 'Wind calm'
  const from = windFrom === null ? '' : `${String(Math.round(windFrom) || 360).padStart(3, '0')}° at `
  return `Wind ${from}${Math.round(windKt)}${gustKt ? ` gusting ${Math.round(gustKt)}` : ''} kt`
}

const SKY = [
  [0.05, 'Clear'],
  [0.3, 'Few clouds'],
  [0.6, 'Scattered cloud'],
  [0.9, 'Broken cloud'],
  [Infinity, 'Overcast'],
]
const skyText = (cover) => SKY.find(([limit]) => cover < limit)[1]

/** The weather being flown in, over the 3D view. Pressing it switches live weather on or off. */
export function WeatherPill({ status, weather, onToggle, className }) {
  let title = 'Live weather off'
  let details = []
  if (status === 'loading') title = 'Loading live weather…'
  if (status === 'error') title = 'Live weather unavailable'
  if (status === 'ready') {
    title = weather.condition ?? skyText(weather.cover)
    const [lowest] = weather.layers
    details = [
      weather.temperature === null ? null : signed(weather.temperature),
      windText(weather),
      lowest && `Cloud about ${lowest.base.toLocaleString()} ft`,
    ].filter(Boolean)
  }
  const observed = weather && new Date(weather.observedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

  return (
    <button
      type="button"
      aria-pressed={status !== 'off'}
      aria-label={`Live weather: ${[title, ...details].join(', ')}`}
      onClick={onToggle}
      title={
        status === 'off'
          ? 'Turn live weather on'
          : `${observed ? `Reported at ${weather.station}, ${observed}. Cloud height is estimated. ` : ''}Click to turn live weather off`
      }
      className={className}
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0">
        <path d="M18 10h-1.26A8 8 0 1 0 9 20h9a5 5 0 0 0 0-10z"></path>
        {status === 'off' && <line x1="2" y1="2" x2="22" y2="22"></line>}
      </svg>
      <span className="flex min-w-0 flex-wrap gap-x-2 text-left">
        <span>{title}</span>
        {details.map((detail) => (
          <span key={detail} className="font-normal text-slate-200">{detail}</span>
        ))}
      </span>
    </button>
  )
}
