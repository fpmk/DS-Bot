// Browser half: the Agent Intelligence Engine settings page. It edits the volatile fields
// of this plugin's row through the settings service, so nothing here writes files.
// Plain JS artifact in the DSH module-loader format, like the shipped client templates.
window.__ModuleLoader__.load({
  id: 'agent-intelligence-engine',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const ENTRY_ID = 'agent-intelligence-engine'

    const style = {
      page: { padding: '18px 20px 28px', display: 'flex', flexDirection: 'column', gap: '14px', maxWidth: '720px' },
      title: { margin: 0, fontSize: '18px', fontWeight: 600 },
      note: { margin: 0, fontSize: '12px', opacity: 0.7, lineHeight: 1.5 },
      row: { display: 'grid', gridTemplateColumns: '180px minmax(0, 1fr)', gap: '10px 14px', alignItems: 'center' },
      label: { fontSize: '13px', fontWeight: 500 },
      input: { width: '100%', boxSizing: 'border-box', padding: '6px 8px', borderRadius: '6px', border: '1px solid rgba(128,128,128,.45)', background: 'transparent', color: 'inherit', font: 'inherit' },
      hint: { gridColumn: '2', fontSize: '11px', opacity: 0.6, marginTop: '-6px' },
      actions: { display: 'flex', gap: '10px', alignItems: 'center', marginTop: '4px' },
      button: { padding: '6px 14px', borderRadius: '6px', border: '1px solid rgba(128,128,128,.5)', background: 'transparent', color: 'inherit', cursor: 'pointer', font: 'inherit' },
      status: { fontSize: '12px', opacity: 0.8 },
      textarea: { width: '100%', boxSizing: 'border-box', minHeight: '84px', padding: '6px 8px', borderRadius: '6px', border: '1px solid rgba(128,128,128,.45)', background: 'transparent', color: 'inherit', font: '12px/1.5 ui-monospace, monospace' },
    }

    const EMPTY = { mode: 'passive', autoRoute: true, fast: '', economy: '', reasoning: '', vision: '', maxCostUsdPerTask: 0, maxLlmCallsPerTask: 0, pricingJson: '' }

    function draftFrom(value) {
      const merged = Object.assign({}, EMPTY, value || {})
      return {
        mode: merged.mode || 'passive',
        autoRoute: merged.autoRoute !== false,
        fast: merged.fast || '',
        economy: merged.economy || '',
        reasoning: merged.reasoning || '',
        vision: merged.vision || '',
        maxCostUsdPerTask: typeof merged.maxCostUsdPerTask === 'number' ? merged.maxCostUsdPerTask : 0,
        maxLlmCallsPerTask: typeof merged.maxLlmCallsPerTask === 'number' ? merged.maxLlmCallsPerTask : 0,
        pricingJson: merged.pricingJson || '',
      }
    }

    function pageFor(ctx) {
      const form = ctx.configForms.get(ENTRY_ID)
      const subscribe = listener => form.subscribe(listener)
      const snapshot = () => form.getSnapshot()

      return function AgentIntelligenceSettings() {
        const state = React.useSyncExternalStore(subscribe, snapshot, snapshot)
        const [draft, setDraft] = React.useState(null)
        const [message, setMessage] = React.useState('')
        const [busy, setBusy] = React.useState(false)
        const seeded = React.useRef(undefined)

        React.useEffect(() => {
          if (state.status !== 'ready') return
          if (seeded.current === state.revision && draft !== null) return
          seeded.current = state.revision
          setDraft(draftFrom(state.value))
        }, [state.status, state.revision, state.value])

        if (state.status === 'loading') return h('div', { style: style.page }, h('p', { style: style.note }, 'Loading settings…'))
        if (state.status === 'unavailable') return h('div', { style: style.page }, h('p', { style: style.note }, 'The engine settings are not served by this DSH profile.'))

        const current = draft || draftFrom(state.value)
        const update = (key, value) => { setDraft(Object.assign({}, current, { [key]: value })); setMessage('') }
        const disabled = busy || !state.writable

        const save = async () => {
          setBusy(true)
          setMessage('')
          try {
            const value = draftFrom(current)
            const ops = [
              { op: 'set', path: ['mode'], value: value.mode },
              { op: 'set', path: ['autoRoute'], value: value.autoRoute },
              { op: 'set', path: ['fast'], value: value.fast },
              { op: 'set', path: ['economy'], value: value.economy },
              { op: 'set', path: ['reasoning'], value: value.reasoning },
              { op: 'set', path: ['vision'], value: value.vision },
              { op: 'set', path: ['maxCostUsdPerTask'], value: Number(value.maxCostUsdPerTask) || 0 },
              { op: 'set', path: ['maxLlmCallsPerTask'], value: Number(value.maxLlmCallsPerTask) || 0 },
              { op: 'set', path: ['pricingJson'], value: value.pricingJson },
            ]
            const accepted = await form.mutate(ops, state.revision)
            setMessage(accepted ? 'Saved. It applies to the running engine; inactive modes take effect on the next turn.' : 'The host refused the write. Reload and try again.')
          } catch (error) {
            setMessage('Save failed: ' + (error && error.message ? error.message : String(error)))
          } finally {
            setBusy(false)
          }
        }

        const field = (key, label, hint) => [
          h('label', { key: key + '-l', style: style.label, htmlFor: 'aie-' + key }, label),
          h('input', {
            key: key + '-i', id: 'aie-' + key, style: style.input, value: current[key], disabled,
            onChange: event => update(key, event.target.value),
          }),
          hint ? h('span', { key: key + '-h', style: style.hint }, hint) : null,
        ]

        return h('div', { style: style.page },
          h('h2', { style: style.title }, 'Agent Intelligence Engine'),
          h('p', { style: style.note }, 'Routes each operation to a model, verifies execution and records cost. Leaving a model field empty derives that route from the models DSH serves.'),
          h('div', { style: style.row },
            h('label', { htmlFor: 'aie-mode', style: style.label }, 'Mode'),
            h('select', {
              id: 'aie-mode', style: style.input, value: current.mode, disabled,
              onChange: event => update('mode', event.target.value),
            },
              h('option', { value: 'passive' }, 'Passive — tools only, never changes a turn'),
              h('option', { value: 'assisted' }, 'Assisted — routes live turns and records outcomes'),
              h('option', { value: 'managed' }, 'Managed — routes and runs engine-owned tasks')),
            h('label', { htmlFor: 'aie-auto', style: style.label }, 'Auto-route turns'),
            h('input', {
              id: 'aie-auto', type: 'checkbox', checked: current.autoRoute, disabled,
              onChange: event => update('autoRoute', event.target.checked),
            }),
            h('span', { style: style.hint }, 'Only acts outside passive mode.'),
            field('fast', 'Fast route', 'Simple commands, navigation and DOM work.'),
            field('economy', 'Economy route', 'Cheap bulk or extraction work.'),
            field('reasoning', 'Reasoning route', 'Planning, debugging, recovery and test analysis.'),
            field('vision', 'Vision route', 'Screenshots and visual element recognition; must accept images.')),
          h('div', { style: style.row },
            h('label', { htmlFor: 'aie-cost', style: style.label }, 'Cost budget / task (USD)'),
            h('input', { id: 'aie-cost', type: 'number', min: 0, step: '0.01', style: style.input, value: current.maxCostUsdPerTask, disabled, onChange: event => update('maxCostUsdPerTask', event.target.value) }),
            h('span', { style: style.hint }, '0 means no limit. Prices come from the price cards below.'),
            h('label', { htmlFor: 'aie-calls', style: style.label }, 'LLM calls / task'),
            h('input', { id: 'aie-calls', type: 'number', min: 0, step: 1, style: style.input, value: current.maxLlmCallsPerTask, disabled, onChange: event => update('maxLlmCallsPerTask', event.target.value) }),
            h('span', { style: style.hint }, '0 means no limit.')),
          h('label', { htmlFor: 'aie-pricing', style: style.label }, 'Price cards (JSON)'),
          h('textarea', {
            id: 'aie-pricing', style: style.textarea, value: current.pricingJson, disabled, spellCheck: false,
            placeholder: '[{"provider":"deepseek","model":"deepseek-flash","inputPerMillion":0.1,"outputPerMillion":0.4}]',
            onChange: event => update('pricingJson', event.target.value),
          }),
          h('div', { style: style.actions },
            h('button', { type: 'button', style: style.button, onClick: save, disabled }, busy ? 'Saving…' : 'Save'),
            message ? h('span', { style: style.status, role: 'status' }, message) : null))
      }
    }

    return {
      inject: ['slots', 'configForms'],
      apply(ctx) {
        return ctx.effect(() => ctx.configForms.whileServed([ENTRY_ID], () => ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: ENTRY_ID,
          order: 800,
          label: () => 'Agent Intelligence Engine',
        }, pageFor(ctx)))))
      },
    }
  },
})
