import type { Classification, Complexity, Operation, OperationCategory, OperationNeeds, RouteClass } from '../types.ts'

interface Rule {
  category: OperationCategory
  confidence: number
  signal: string
  test: (text: string) => boolean
}

const ACTION_WORDS = /\b(open|go to|navigate|visit|click|type|fill|submit|scroll|hover|upload|download|press|select|tap)\b/
const VISION_WORDS = /\b(screenshot|image|picture|visually|looks? like|see (?:the|this) (?:screen|page)|pixel|recogni[sz]e|what is on screen)\b/
const BROWSER_WORDS = /\b(browser|tab|page|website|site|url|http|form|modal|popup|button|checkbox|dropdown|menu)\b/
const DOM_WORDS = /\b(dom|selector|aria|element|snapshot|attribute|bounding box|accessible name|xpath)\b/
const NAVIGATION_WORDS = /\b(open|go to|navigate|visit|go back|refresh)\b/
const PLANNING_WORDS = /\b(plan|design|architect|strategy|break (?:it )?down|roadmap|multi-step|then|after that|first .* then)\b/
const DEBUG_WORDS = /\b(debug|bug|error|exception|stack trace|fails?|failing|broken|why does|root cause|investigate|diagnose)\b/
const RECOVERY_WORDS = /\b(retry|recover|stuck|try again|fallback|unblock|regain)\b/
const TEST_WORDS = /\b(test|qa|regression|assert|test plan|check (?:the )?flow|verify the flow)\b/
const VERIFY_WORDS = /\b(verify|confirm|ensure|check that|assert)\b/
const EXTRACT_WORDS = /\b(extract|summari[sz]e|list all|parse|collect|gather)\b/
const GREETING = /^\s*(hi|hello|hey|thanks|thank you|ok|okay|sure|yes|no|great|cool)\b/i

const RULES: Rule[] = [
  { category: 'vision', confidence: 0.9, signal: 'vision words', test: text => VISION_WORDS.test(text) },
  { category: 'testing', confidence: 0.85, signal: 'test words', test: text => TEST_WORDS.test(text) },
  { category: 'debugging', confidence: 0.8, signal: 'debug words', test: text => DEBUG_WORDS.test(text) },
  { category: 'recovery', confidence: 0.75, signal: 'recovery words', test: text => RECOVERY_WORDS.test(text) },
  { category: 'planning', confidence: 0.75, signal: 'planning words', test: text => PLANNING_WORDS.test(text) },
  { category: 'browser', confidence: 0.7, signal: 'browser words', test: text => BROWSER_WORDS.test(text) && ACTION_WORDS.test(text) },
  { category: 'dom', confidence: 0.65, signal: 'dom words', test: text => DOM_WORDS.test(text) },
  { category: 'navigation', confidence: 0.6, signal: 'navigation words', test: text => NAVIGATION_WORDS.test(text) },
  { category: 'verification', confidence: 0.6, signal: 'verification words', test: text => VERIFY_WORDS.test(text) },
  { category: 'extraction', confidence: 0.55, signal: 'extraction words', test: text => EXTRACT_WORDS.test(text) },
]

/** Route class per category, before capability constraints. */
const CLASS_OF: Record<OperationCategory, RouteClass> = {
  chat: 'fast',
  extraction: 'economy',
  navigation: 'fast',
  browser: 'fast',
  dom: 'fast',
  vision: 'vision',
  planning: 'reasoning',
  debugging: 'reasoning',
  recovery: 'reasoning',
  verification: 'fast',
  testing: 'reasoning',
  unknown: 'fast',
}

export function routeClassFor(category: OperationCategory, needs: OperationNeeds): RouteClass {
  if (needs.vision) return 'vision'
  return CLASS_OF[category]
}

function complexityOf(text: string, category: OperationCategory, needs: OperationNeeds): Complexity {
  const length = text.trim().length
  if (length === 0) return 'trivial'
  const multiStep = /\b(then|after that|and then|finally|first.*next)\b/i.test(text)
  if (length > 1_500 || (multiStep && length > 300)) return 'complex'
  if (needs.vision || category === 'planning' || category === 'debugging' || category === 'testing' || multiStep) return 'moderate'
  if (length < 60 && (GREETING.test(text) || category === 'chat')) return 'trivial'
  return length > 400 ? 'moderate' : 'simple'
}

/**
 * Deterministic classification. It exists so the router can pick a cheap route without
 * a model call; an ambiguous operation says so through a low confidence rather than
 * pretending to know.
 */
export function classify(operation: Operation): Classification {
  const text = (operation.text ?? '').trim()
  const needs: OperationNeeds = {
    vision: operation.vision === true,
    tools: operation.tools === true,
    longContext: operation.longContext === true,
  }
  const signals: string[] = []
  let category: OperationCategory = 'chat'

  if (operation.category !== undefined) {
    category = operation.category
    signals.push('caller category')
  } else if (text !== '') {
    const rule = RULES.find(candidate => candidate.test(text))
    if (rule !== undefined) {
      category = rule.category
      signals.push(rule.signal)
    }
  }

  if (VISION_WORDS.test(text)) {
    needs.vision = true
    signals.push('vision need')
  }
  if (operation.tools === true || ACTION_WORDS.test(text) || BROWSER_WORDS.test(text) || DOM_WORDS.test(text)) {
    needs.tools = true
    signals.push('tool need')
  }
  if (operation.longContext === true || text.length > 4_000 || /\b(entire file|whole document|full page text)\b/i.test(text)) {
    needs.longContext = true
    signals.push('long context need')
  }

  if (category === 'chat' && GREETING.test(text)) {
    signals.push('greeting')
    return { category, complexity: 'trivial', needs, confidence: 0.8, signals }
  }
  if (category === 'chat' && text.length > 120) signals.push('length only')

  const complexity = complexityOf(text, category, needs)
  const matched = operation.category !== undefined || signals.some(signal => signal !== 'tool need' && signal !== 'vision need' && signal !== 'long context need' && signal !== 'length only')
  const confidence = matched ? 0.75 : text === '' ? 0.2 : 0.45
  return { category, complexity, needs, confidence, signals }
}
