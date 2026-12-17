// Today's diet on Home: eaten against the target, one tap into the Diet screen.
import { useNavigate } from 'react-router-dom'
import { t } from '../lib/i18n.js'
import { todayISO } from '../lib/format.ts'
import { targetsOf, totalsOn } from '../lib/diet.js'
import CardHead from './CardHead.jsx'
import Icon from './Icon.jsx'

export function DietCard({ S }) {
  const nav = useNavigate()
  const targets = targetsOf(S)
  const totals = totalsOn(S, todayISO())
  const pct = targets?.kcal ? Math.min(100, Math.round((totals.kcal / targets.kcal) * 100)) : 0
  return <div className="card tap-host">
    <CardHead icon="flame" tint="var(--orange)" title={t('Diet')}
      sub={targets
        ? t('{0} of {1} kcal · protein {2} of {3} g', totals.kcal, targets.kcal, totals.protein, targets.protein)
        : t('{0} kcal logged today', totals.kcal)}
      open={{ onClick: () => nav('/diet') }}
      action={<Icon name="chevronRight" className="chev" />} />
    {targets?.kcal ? <div style={{ height: 8, borderRadius: 4, background: 'var(--frost-soft)', overflow: 'hidden' }}>
      <div style={{ height: '100%', width: pct + '%', borderRadius: 4,
        background: totals.kcal > targets.kcal ? 'var(--red)' : 'var(--green)' }} />
    </div> : null}
  </div>
}
