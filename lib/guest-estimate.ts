// A chat estimate cannot create a reservation. Sample checkout is a separate, explicit flow.
import { actor, rupees } from './world/model.ts'
import { interpret, normalize, validItem, areas } from './world/intent.ts'
import { localCandidates, options, summary } from './world/market.ts'
import type { RequestDraft } from './request-draft.ts'

type Estimate = NonNullable<NonNullable<RequestDraft['samChat']>['estimate']>
function location(seller: string, region: string) {
  const name = actor(seller).name
  return name.endsWith(' · ' + region) ? name : name + ', ' + region
}
export function guestEstimate(text: string, hasMatch: boolean, context?: Estimate) {
  const s = normalize(text).replace(/^(?:(?:actually|please|now|instead|आता|अब) )+/, '')
  const editing =
    context &&
    /^(?:add |also |include |plus |and |make |change |remove |drop |without |instead |replace |only |keep |no |और |आणि |जोडा |for |\d+ (?:kg|किलो|people|seats?|guests?|लोग|जणांसाठी)|\d+$)/.test(
      s,
    )
  const planning =
    /(?:^| )(?:compare|estimate|budget|under|within|cheaper|cheapest|below|dinner|lunch|meal|बजट|बजेट|जेवण|खाना|rupees|रुपये|रुपयात|रुपयों)(?: |$)|₹|(?:open|start|set up|setup).*?(?:cafe|café|coffee shop)/u.test(
      s,
    )
  const refining =
    context &&
    (areas.some((a) => 'in ' + normalize(a) === s) ||
      /^(?:anywhere|all areas|show alternatives|cheaper|cheapest)$/.test(s))
  if (hasMatch && !editing && !planning && !refining) return null
  if (
    context &&
    (context.lines.some((l) => !validItem(l.item)) || (context.area && !areas.includes(context.area)))
  )
    return null
  const prior = context && { ...context, note: '' }
  const result = interpret(text, prior)
  if (!result.plan) {
    if (!(editing || planning)) return null
    return { reply: result.reply, estimate: context }
  }
  const plan = result.plan
  if (!plan.lines.length)
    return { reply: 'Your sample list is empty. What would you like to plan next?', estimate: undefined }
  const delta = new Map<string, number>()
  const offers = plan.lines.map((line) => options(line, plan.area, 0, delta, localCandidates(line)))
  const selected = offers.map((list) => list.find((o) => !o.short) ?? list[0])
  if (selected.some((o) => !o)) return null
  const totals = summary(plan, selected)
  const lines = selected.map((o, i) => {
    const label = location(o.seller, o.region)
    const item = plan.lines[i]
    if (o.service) return item.qty + ' × ' + o.name + ' · ' + label + ' · quote needed'
    const packs =
      o.units > 1 ? ' (' + o.packs + (o.packs === 1 ? ' pack of ' : ' packs of ') + o.units + ')' : ''
    const short = o.short ? ' · short by ' + o.short + ' packs' : ''
    return (
      item.qty +
      ' ' +
      (o.unit === 'kg' ? 'kg ' : '') +
      o.name +
      packs +
      ' · ' +
      label +
      ' · ' +
      rupees(o.total) +
      short
    )
  })
  const alternatives =
    selected.length === 1
      ? offers[0]
          .filter((o) => o.seller !== selected[0].seller && !o.short)
          .slice(0, 2)
          .map(
            (o) => location(o.seller, o.region) + (o.service ? ' · quote needed' : ' · ' + rupees(o.total)),
          )
      : []
  const estimate = {
    lines: plan.lines,
    area: plan.area,
    budget: plan.budget,
    ...(plan.occasion ? { occasion: plan.occasion } : {}),
  }
  return {
    estimate,
    reply: [
      'Sample estimate · ' + totals.text,
      plan.budget
        ? 'Budget ' +
          rupees(plan.budget) +
          (selected.some((o) => o.service) ? ' · Service prices excluded' : '')
        : '',
      plan.note,
      lines.join('\n'),
      alternatives.length ? 'Other options\n' + alternatives.join('\n') : '',
      plan.area && selected.some((o) => !o.local) ? 'Some options are outside ' + plan.area + '.' : '',
      'No order or enquiry was sent. You can change the list or budget.',
    ]
      .filter(Boolean)
      .join('\n\n'),
  }
}
