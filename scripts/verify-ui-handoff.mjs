import assert from 'node:assert/strict'
import { browser, pageErrors, external, fresh, login, BASE_URL } from './isolated-browser.mjs'

async function checkHomeHandoff(page) {
  const input = page.locator('#p6-home-input')
  const dialog = page.locator('.ask-plane[data-handoff]')
  const endpoint = '**/api/requests/resolve'
  const sent = []
  const preview = async route => {
    const body = route.request().postDataJSON()
    sent.push(body)
    await route.continue({ postData: JSON.stringify({ ...body, persist: false }) })
  }
  await page.route(endpoint, preview)
  try {
    await input.fill('   ')
    await input.press('Enter')
    assert.equal(await dialog.count(), 0)
    await input.fill('30 A5 notebooks')
    assert.equal(await dialog.count(), 0)
    await input.press('Enter')
    await dialog.locator('.sam-current .sam-reply').waitFor()
    assert.equal(await dialog.locator('.sam-welcome-orb').count(), 0)
    assert.equal(await page.locator('.sam-home-hero-composer .p6-review-panel').count(), 0)
    assert.equal(await dialog.locator('.sam-message').innerText(), '30 A5 notebooks')
    assert.equal(sent.length, 1)
    assert.equal(sent[0].source, 'typed')
    assert.match(sent[0].samThread, /^[a-f0-9]{32}$/)
    assert.equal(await input.inputValue(), '')
    assert.equal(new URL(page.url()).search, '')
    await dialog.locator('.sam-dismiss').click()
    await page.waitForFunction(() => document.activeElement?.id === 'p6-home-input')
    await input.fill('hello')
    await page.locator('.sam-home-hero-composer button[type=submit]').click()
    await dialog.locator('.sam-current .sam-reply').waitFor()
    assert.equal(sent.length, 2)
    assert.equal(sent[1].samThread, sent[0].samThread)
    await dialog.locator('.sam-dismiss').click()
    await page.waitForFunction(() => document.activeElement?.id === 'p6-home-input')
  } finally {
    await page.unroute(endpoint, preview)
  }
}

async function checkAskDock(page, trigger) {
  const dialog = page.getByRole('dialog')
  const bar = dialog.locator('.p6-composer-card')
  const input = dialog.locator('#p6-ask-input')
  await trigger.click()
  await input.waitFor()
  const start = await bar.boundingBox()
  await input.fill('30 A5 notebooks and binding for 2 reports on Saturday')
  await input.press('Shift+Enter')
  assert.deepEqual(await bar.boundingBox(), start, 'Typing moved the Ask Sam bar')
  const endpoint = '**/api/requests/resolve'
  let release
  let gate = new Promise(resolve => { release = resolve })
  async function checkPending() {
    const row = dialog.locator('.sam-thinking')
    await row.waitFor()
    assert.equal(await input.inputValue(), '', 'Sent text must clear before the response arrives')
    const orb = await row.locator('.sam-orb').boundingBox()
    const label = await row.locator(':scope > span:last-child').boundingBox()
    const current = await dialog.locator('.sam-current').boundingBox()
    assert.ok(orb.x - current.x <= 17 && orb.width <= 48, 'Expected a small, left-aligned bubble')
    assert.ok(label.x > orb.x + orb.width && label.x - orb.x - orb.width <= 16)
    assert.ok(Math.abs((orb.y + orb.height / 2) - (label.y + label.height / 2)) < 1)
  }
  const preview = async route => {
    await gate
    // Use the real request resolver without storing a test draft.
    await route.continue({ postData: JSON.stringify({ ...route.request().postDataJSON(), persist: false }) })
  }
  await page.route(endpoint, preview)
  try {
    await input.press('Enter')
    const bubble = dialog.locator('.sam-thinking .sam-droplet[data-mode="thinking"]')
    await checkPending()
    assert.equal(await bubble.locator('*').count(), 0)
    assert.ok(await bubble.evaluate(el => matchMedia('(prefers-reduced-motion: reduce)').matches ||
      el.getAnimations().some(animation => animation.animationName === 'sam-float')))
    await bar.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)))
    const dock = await bar.boundingBox()
    assert.ok(dock.y > start.y && Math.abs(dock.y + dock.height - page.viewportSize().height + 24) < 1)
    await input.fill('hello')
    release()
    await dialog.locator('.p6-review-panel').waitFor()
    assert.equal(await input.inputValue(), 'hello', 'Reply overwrote a new message')
    assert.deepEqual(await bar.boundingBox(), dock, 'Response moved the docked bar')
    assert.equal(await dialog.locator('.p6-review-panel').evaluate(el =>
      getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)')
    const firstReply = await dialog.locator('.sam-reply').innerText()
    assert.ok(firstReply)
    await dialog.locator('.sam-review-controls > summary').click()
    assert.ok(await dialog.locator('.p6-correction-form').isVisible())
    gate = new Promise(resolve => { release = resolve })
    await dialog.locator('.sam-send').click()
    await checkPending()
    await dialog.locator('.sam-turn').waitFor()
    await input.fill('hello')
    release()
    await dialog.locator('.sam-thinking').waitFor({ state: 'hidden' })
    assert.deepEqual(await dialog.locator('.sam-message').allTextContents(),
      ['30 A5 notebooks and binding for 2 reports on Saturday', 'hello'])
    assert.equal(await dialog.locator('.sam-turn .sam-reply').innerText(), firstReply)
    assert.equal(await dialog.locator('.sam-turn button').count(), 0)
    assert.equal(await dialog.locator('.sam-reply').count(), 2)
    assert.deepEqual(await bar.boundingBox(), dock, 'Follow-up moved the docked bar')
    assert.equal(await input.inputValue(), 'hello', 'Even repeated text is a new message')
    await page.route(endpoint, route => route.fulfill({ status: 503, json: { error: 'Test unavailable' } }), { times: 1 })
    await input.press('Enter')
    await dialog.getByText('Test unavailable').waitFor()
    assert.equal(await input.inputValue(), 'hello', 'Failed message should be available to retry')
    await page.mouse.click(4, 4)
    await page.keyboard.press('Escape')
    assert.ok(await dialog.isVisible())
    await dialog.getByRole('button', { name: /close request sheet/i }).click()
    await dialog.waitFor({ state: 'hidden' })
    await trigger.waitFor()
    await page.locator('.sam-island-wrap').evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)))
  } finally {
    release()
    await page.unroute(endpoint, preview)
  }
}

// Exercise persistence against the real, isolated database as well as the
// non-persisting layout checks. Keep other suites' seeded drafts untouched.
async function checkChatHistory(otherAccount) {
  const buyer = await fresh()
  const ids = []
  try {
    await login(buyer, 'buyer1@samatva.local')
    const ask = buyer.getByRole('button', { name: 'Ask Sam', exact: true })
    const dialog = buyer.getByRole('dialog', { name: 'Ask Sam' })
    const input = dialog.locator('#p6-ask-input')
    const messages = ['30 A5 notebooks under ₹1400', 'Two reports for spiral binding']
    await ask.click()
    for (const message of messages) {
      await input.fill(message)
      const [response] = await Promise.all([
        buyer.waitForResponse(r => r.url().endsWith('/api/requests/resolve') &&
          r.request().postDataJSON()?.text === message),
        input.press('Enter'),
      ])
      const { persistedId, draft } = await response.json()
      assert.ok(!draft.samChat?.estimateOnly, 'Permanent accounts must use connected data')
      assert.ok(persistedId)
      ids.push(persistedId)
      await dialog.locator('.sam-thinking').waitFor({ state: 'hidden' })
    }
    const replies = await dialog.locator('.sam-reply').allTextContents()
    assert.equal(replies.length, 2)
    assert.ok(await buyer.evaluate(() => !JSON.stringify(localStorage).includes('30 A5 notebooks')))
    await dialog.getByRole('button', { name: /close request sheet/i }).click()
    await buyer.reload({ waitUntil: 'networkidle' })
    const [history] = await Promise.all([
      buyer.waitForResponse(r => r.url().includes('/api/requests/history?')),
      ask.click(),
    ])
    assert.deepEqual((await history.json()).turns.map(turn => turn.id), ids)
    assert.deepEqual(await dialog.locator('.ask-tools > *').allTextContents(), ['Activity'])
    await input.fill('hi')
    assert.equal(await dialog.locator('.sam-message').count(), 0)
    const [hello] = await Promise.all([
      buyer.waitForResponse(r => r.url().endsWith('/api/requests/resolve')),
      input.press('Enter'),
    ])
    const { persistedId } = await hello.json()
    assert.ok(persistedId)
    ids.push(persistedId)
    await dialog.locator('.sam-current .sam-reply').waitFor()
    assert.deepEqual(await dialog.locator('.sam-message').allTextContents(), ['hi'])
    assert.deepEqual(await dialog.locator('.sam-reply').allTextContents(), ['Hi! What can I help you with today?'])
    await dialog.getByRole('button', { name: 'Earlier messages' }).click()
    await dialog.locator('.sam-turn').first().waitFor()
    assert.deepEqual(await dialog.locator('.sam-turn .sam-message').allTextContents(), messages)
    assert.deepEqual(await dialog.locator('.sam-turn .sam-reply').allTextContents(), replies)
    assert.equal(await dialog.locator('.sam-turn button').count(), 0)
    const otherHistory = await otherAccount.request.get(history.url())
    assert.equal(otherHistory.status(), 200)
    assert.deepEqual((await otherHistory.json()).turns, [])
    console.log('PASS · Ask Sam restores sent messages and replies, scoped to their owner')
    assert.equal(await dialog.locator('a[href*="/world"]').count(), 0)
    assert.doesNotMatch(await dialog.innerText(), /fictional world|samatva world/i)
  } finally {
    for (const id of ids) {
      const removed = await buyer.evaluate(async id =>
        (await fetch('/api/requests/draft?id=' + encodeURIComponent(id), { method: 'DELETE' })).ok, id)
      assert.ok(removed)
    }
    await buyer.close()
  }
}

async function checkFocus(page, trigger, closeName) {
  const dialog = page.getByRole('dialog')
  await trigger.click()
  await dialog.waitFor()
  for (const key of ['Tab', 'Shift+Tab']) {
    for (let i = 0; i < 14; i++) {
      assert.ok(await dialog.evaluate(el => el.contains(document.activeElement)), key + ' escaped dialog')
      await page.keyboard.press(key)
    }
  }
  const input = dialog.locator('#p6-ask-input')
  await input.fill('Keep my request')
  await page.keyboard.press('Escape')
  await page.mouse.click(4, 4)
  assert.ok(await dialog.isVisible())
  assert.equal(await input.inputValue(), 'Keep my request')
  await dialog.getByRole('button', { name: closeName }).click()
  await dialog.waitFor({ state: 'hidden' })
  await page.waitForFunction(el => el === document.activeElement, await trigger.elementHandle(), { timeout: 1800 })
}

try {
  const page = await fresh()
  await page.goto(BASE_URL, { waitUntil: 'networkidle' })
  const hero = page.locator('#top')
  assert.equal(await hero.getByRole('link').count(), 3)
  const experience = await hero.getByRole('link', { name: 'Experience it' }).boundingBox()
  const contact = await hero.getByRole('link', { name: 'Get in touch' }).boundingBox()
  assert.ok(contact.y > experience.y + experience.height && contact.x === experience.x)
  const intro = hero.locator('p')
  assert.equal(await intro.locator('br + strong').innerText(), 'Samatva')
  assert.ok(await intro.evaluate(el => getComputedStyle(el.querySelector('strong')).color !== getComputedStyle(el).color))
  if (page.viewportSize().width >= 768) {
    assert.equal(await intro.evaluate(el => Math.round(el.offsetHeight / parseFloat(getComputedStyle(el).lineHeight))), 2)
    for (const name of ['Experience it', 'Get in touch']) {
      const action = hero.getByRole('link', { name })
      await action.scrollIntoViewIfNeeded()
      const before = await action.boundingBox()
      await action.hover()
      await action.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)))
      assert.deepEqual(await action.boundingBox(), before, name + ' moved on hover')
    }
  }
  const process = page.locator('#process')
  const ecosystem = process.getByRole('img', { name: /Samatva connects/ })
  await ecosystem.scrollIntoViewIfNeeded()
  await ecosystem.evaluate(image => image.decode())
  const compact = await page.evaluate(() => matchMedia('(max-width: 879px)').matches)
  const expected = compact ? 'samatva-connections-compact.svg' : 'samatva-connections.svg'
  assert.equal(await ecosystem.evaluate(image => new URL(image.currentSrc).pathname), '/design/' + expected)
  const diagram = await ecosystem.boundingBox()
  assert.ok(Math.abs(diagram.width / diagram.height - (compact ? 400 / 560 : 1200 / 610)) < 0.01)
  const offers = page.getByRole('list', { name: 'What we offer' })
  assert.equal(await offers.count(), 1)
  assert.equal(await offers.getByRole('listitem').count(), 12)
  if (await page.evaluate(() => !matchMedia('(prefers-reduced-motion: reduce)').matches)) {
    const pause = page.getByRole('checkbox', { name: 'Pause feature scrolling' })
    await pause.check()
    assert.equal(await offers.evaluate(el => getComputedStyle(el).animationPlayState), 'paused')
    await pause.uncheck()
    assert.equal(await offers.evaluate(el => getComputedStyle(el).animationPlayState), 'running')
  }
  assert.equal(await page.locator('#sample-demo, .sam-sample-section, .sam-island').count(), 0)
  assert.equal(await page.getByRole('link', { name: 'Experience it' }).getAttribute('href'), '/login?next=/home')
  const plans = page.locator('#plans article')
  assert.deepEqual(await plans.locator('h3').allTextContents(), ['Personal & Starter', 'Business', 'Enterprise', 'Customization you need'])
  for (const plan of await plans.all()) assert.equal(await plan.locator('li').count(), 3)
  assert.equal(await plans.locator('a, button').count(), 0)
  assert.equal(await page.locator('#plans [data-featured]').count(), 0)
  assert.doesNotMatch(await page.locator('#plans').innerText(), /simulated|automatic renewals/i)
  const help = page.locator('#plans a')
  assert.equal(await help.count(), 1)
  assert.equal(await help.innerText(), 'Get help choosing a plan')
  assert.equal(await help.getAttribute('href'), '/contact')
  const platform = page.locator('#platform')
  const panels = platform.locator('details')
  const sectionHeight = (await platform.boundingBox()).height
  assert.equal(await platform.locator('details[open]').count(), 0)
  for (const index of [0, 1, 2, 2]) {
    const panel = panels.nth(index)
    const summary = panel.locator('summary')
    await summary.click()
    await platform.evaluate(el => Promise.all(el.getAnimations({ subtree: true }).map(a => a.finished)))
    assert.equal((await platform.boundingBox()).height, sectionHeight)
    if (await panel.evaluate(el => el.open)) {
      assert.equal(await platform.locator('details[open]').count(), 1)
      const heading = await summary.boundingBox()
      const answer = await panel.locator('p').boundingBox()
      const section = await platform.boundingBox()
      assert.ok(answer.y >= heading.y + heading.height - 1)
      assert.ok(answer.y + answer.height <= section.y + section.height)
    }
  }
  assert.equal(await platform.locator('details[open]').count(), 0)
  const footer = page.locator('#footer')
  await footer.scrollIntoViewIfNeeded()
  assert.equal(await footer.getByRole('navigation').count(), 6)
  const legal = footer.getByRole('navigation', { name: 'Legal' })
  assert.deepEqual(await legal.getByRole('link').evaluateAll(links => links.map(link => link.getAttribute('href'))),
    ['/info/terms', '/info/privacy', '/info/cookies'])
  const topicLinks = await footer.locator('nav a[href^="/info/"]').evaluateAll(links =>
    links.map(link => link.getAttribute('href')))
  assert.equal(topicLinks.length, 21)
  assert.equal(new Set(topicLinks).size, topicLinks.length)
  assert.equal(await footer.locator('a[href*="github.com"], a[href^="mailto:"]').count(), 0)
  for (const name of [/Google Play/, /App Store/]) {
    const store = footer.getByRole('button', { name })
    assert.ok(await store.isDisabled())
    assert.ok(await store.evaluate(el => {
      const style = getComputedStyle(el)
      return style.borderWidth === '0px' && style.backgroundColor === 'rgba(0, 0, 0, 0)' && style.boxShadow === 'none'
    }))
  }
  const photos = footer.locator('img[src^="/design/footer/"]')
  assert.equal(await photos.count(), 3)
  await photos.evaluateAll(images => Promise.all(images.map(image => image.decode())))
  const sceneUrls = await photos.evaluateAll(images => images.map(image => image.currentSrc))
  assert.equal(new Set(sceneUrls).size, 3)
  const bottomGap = await photos.first().evaluate(image =>
    document.documentElement.scrollHeight - (image.getBoundingClientRect().bottom + window.scrollY))
  assert.ok(Math.abs(bottomGap) <= 1, 'Footer lettering should meet the bottom edge')
  const pausePhotos = footer.getByRole('checkbox', { name: 'Pause footer slideshow' })
  const animations = () => photos.evaluateAll(images =>
    images.flatMap(image => image.getAnimations().map(animation => animation.playState)))
  if (await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)) {
    assert.deepEqual(await animations(), [])
  } else {
    await pausePhotos.check()
    assert.deepEqual(await animations(), ['paused', 'paused'])
    await pausePhotos.uncheck()
    assert.deepEqual(await animations(), ['running', 'running'])
  }
  await footer.getByRole('link', { name: 'Products', exact: true }).click()
  await page.waitForURL('**/info/products')
  await page.getByRole('heading', { name: 'Products', exact: true }).waitFor()
  assert.equal(await page.getByRole('link', { name: 'Get in touch with us' }).getAttribute('href'), '/contact')
  await page.getByRole('link', { name: 'Back to footer' }).click()
  await page.waitForURL('**/#footer')
  await page.getByRole('link', { name: 'Get in touch' }).first().click()
  await page.waitForURL('**/contact')
  assert.equal(await page.locator('a[href^="mailto:"]').count(), 1)
  await page.getByRole('link', { name: 'Back home' }).click()
  await page.getByRole('link', { name: 'Experience it' }).waitFor()
  await login(page, 'buyer1@samatva.local')
  const island = page.locator('.sam-island')
  await island.waitFor()
  const original = await island.elementHandle()
  const ask = island.getByRole('button', { name: 'Ask Sam' })
  for (const path of ['/explore', '/activity', '/home']) {
    if (path === '/activity') {
      await ask.click()
      await page.getByRole('dialog').waitFor()
      assert.equal(await island.getAttribute('data-selected'), '2')
      await page.getByRole('button', { name: 'Stop greeting' }).waitFor()
      assert.ok(await page.locator('.ask-plane').evaluate(el =>
        el.clientWidth === innerWidth && el.clientHeight === innerHeight))
      assert.ok(await island.evaluate(el => !!el.closest('[inert]')))
      assert.equal(await page.locator('.sam-orb > :not(.sam-droplet), .ask-plane details').count(), 0)
      assert.deepEqual(await page.locator('.ask-plane a').allTextContents(), ['Activity'])
      await page.locator('#p6-ask-input').fill('Test request')
      const replay = page.getByRole('button', { name: 'Play greeting' })
      await replay.click()
      await page.getByRole('button', { name: 'Stop greeting' }).waitFor()
      await page.locator('#p6-ask-input').fill('')
      await page.getByRole('dialog').getByRole('link', { name: 'Activity' }).click()
    } else {
      await island.locator('a[href="' + path + '"]').click()
    }
    await island.locator('a[href="' + path + '"][aria-current="page"]').waitFor()
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
    assert.ok(await original.evaluate(el => el.isConnected && el === document.querySelector('.sam-island')),
      'Island remounted on ' + path)
  }
  await page.emulateMedia({ reducedMotion: 'reduce' })
  assert.ok(await ask.locator('.sam-ask-label').evaluate(el =>
    el.textContent === 'Ask Sam' && el.getAnimations({ subtree: true }).length === 0))
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  console.log('PASS · Persistent island across Explore, Ask Sam, Activity and Home with reduced motion support')
  assert.equal(await page.locator('.sam-dusk-hero-arcs').count(), 0)
  for (const [width, height] of [[1440,960],[1200,820],[1024,768],[402,874],[390,844],[320,740]]) {
    await page.setViewportSize({ width, height })
    const cards = page.locator('.sam-action-grid a')
    const grid = await cards.evaluateAll(nodes => nodes.map(node => {
      const { x, y } = node.getBoundingClientRect()
      return { x, y, art: node.querySelector('img')?.naturalWidth, fits: node.scrollWidth <= node.clientWidth }
    }))
    assert.equal(grid.length, 6)
    assert.equal(new Set(grid.map(c => c.x)).size, 3)
    assert.equal(new Set(grid.map(c => c.y)).size, 2)
    assert.ok(grid.every(c => c.art && c.fits))
    const avatar = page.locator('.sam-header-avatar')
    assert.equal(await page.locator('.sam-app-bar button:visible').count(), 1)
    await avatar.click()
    const panel = page.locator('#sam-profile-panel')
    await panel.waitFor()
    const rect = await panel.boundingBox()
    assert.ok(rect.x >= 0 && rect.x + rect.width <= width && rect.y + rect.height <= height)
    await page.keyboard.press('Escape')
    await panel.waitFor({ state: 'hidden' })
    assert.ok(await avatar.evaluate(el => document.activeElement === el))
    // The island may still be sliding back into place after closing Ask Sam.
    await page.locator('.sam-island-wrap').evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)))
    const box = await island.boundingBox()
    if (width === 1440 || width === 402) {
      assert.deepEqual(box, width === 1440
        ? { x:472, y:22, width:496, height:62 }
        : { x:20, y:790, width:362, height:64 })
      await checkAskDock(page, ask)
      await checkFocus(page, island.getByRole('button', { name: 'Ask Sam' }), /close request sheet/i)
    }
    const tabs = await island.locator('.sam-tab').evaluateAll(els => els.map(el => el.getBoundingClientRect().toJSON()))
    assert.equal(tabs.length, 5)
    assert.ok(tabs.every(t => t.width >= 44 && t.height >= 44))
    assert.ok(Math.abs(tabs[2].x + tabs[2].width / 2 - width / 2) < 1)
    const input = page.locator('#p6-home-input')
    const bar = page.locator('.sam-home-hero-composer form.p6-composer-card')
    const hero = page.locator('.p6-home-main .sam-dusk-hero')
    const heightOf = el => el.evaluate(node => node.offsetHeight)
    const barHeight = await heightOf(bar)
    const heroHeight = await heightOf(hero)
    assert.ok(barHeight <= 64)
    assert.equal(await input.getAttribute('placeholder'), 'Ask, upload or type')
    await input.click()
    for (const value of ['', '30 notebooks and binding for two reports on Saturday', '']) {
      await input.fill(value)
      assert.equal(await heightOf(bar), barHeight, 'Home input resized at ' + width)
      assert.equal(await heightOf(hero), heroHeight, 'Home hero resized at ' + width)
      assert.ok(await bar.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && !el.innerText.trim()))
      assert.equal(await page.locator('.sam-home-hero-composer .p6-example-chips').count(), 0)
      assert.ok(await bar.getByRole('button', { name: value ? 'Review' : 'Speak' }).isVisible())
    }
    if (width === 1440 || width === 402) await checkHomeHandoff(page)
    await input.blur()
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }
  console.log('PASS · Welcome page, six layout sizes and Ask focus')
  // Personal Home stays minimal: exactly 6 primary actions (3x2 grid) below the hero
  assert.equal(await page.locator('.sam-home-lower, .sam-map-card').count(), 0, 'Personal Home must not render lower/map sections')
  const homeBody = await page.locator('main').innerText()
  for (const removed of [/In progress/i, /View all/i, /caught up/i, /Browse products/i, /Grocery basket/i, /Around you/i, /Explore directory/i, /Illustrative map/i]) {
    assert.doesNotMatch(homeBody, removed, `Removed Home text still visible: ${removed}`)
  }
  const homeActions = await page.locator('.sam-action-grid a').evaluateAll(els => els.map(el => ({
    href: el.getAttribute('href'),
    title: el.querySelector('strong')?.textContent?.trim(),
  })))
  assert.deepEqual(homeActions, [
    { href: '/explore', title: 'Buy products' },
    { href: '/explore?tab=services', title: 'Find services' },
    { href: '/onboarding', title: 'Start a business' },
    { href: '/account#workspaces', title: 'Manage business' },
    { href: '/procurement', title: 'Source & supply' },
    { href: '/explore?tab=businesses', title: 'Grow business' },
  ])
  console.log('PASS · Personal Home renders exact 6-card 3x2 grid')

  // Directory map pins and listing links continue to work on Explore
  await page.goto(`${BASE_URL}/explore`, { waitUntil: 'networkidle' })
  const directory = page.locator('.sam-map-list')
  const stage = page.locator('.sam-map-stage')
  const filters = page.locator('.sam-explore-filters')
  assert.equal(await stage.locator('.sam-map-pin').count(), 3)
  assert.equal(await page.locator('.sam-explore-top .sam-dusk-hero-meta, .sam-explore-top .sam-dusk-hero-arcs').count(), 0)
  const directoryRows = directory.getByRole('link')
  assert.ok(await directoryRows.count() > 3)
  assert.equal(await filters.getByRole('tablist').count(), 0)
  assert.equal(await page.locator('#explore-panel').count(), 0)
  const categories = filters.getByRole('navigation', { name: 'Product categories' })
  const shortcuts = categories.getByRole('link')
  assert.deepEqual(await shortcuts.allTextContents(), [
    'Grocery & pantry', 'Stationery & office', 'Construction materials', 'Restaurant procurement',
  ])
  for (const width of [1440, 1024, 390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    const positions = await shortcuts.evaluateAll(nodes => nodes.map(n => n.offsetTop))
    assert.equal(new Set(positions).size, width < 600 ? 2 : 1)
    const mapPosition = await stage.boundingBox()
    assert.ok(await directory.evaluate(el => {
      el.scrollTop = el.scrollHeight
      return el.scrollTop > 0 && getComputedStyle(el).overflowY === 'auto'
    }))
    assert.deepEqual(await stage.boundingBox(), mapPosition)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    const searchBar = await page.getByRole('search').boundingBox()
    const hero = await page.locator('.sam-explore-top .sam-dusk-hero').boundingBox()
    const mapCard = await page.locator('.sam-map-card').boundingBox()
    assert.equal(searchBar.x, hero.x)
    assert.equal(searchBar.width, hero.width)
    if (width > 980) {
      assert.equal(searchBar.y + searchBar.height, mapCard.y + mapCard.height)
    } else {
      assert.ok(searchBar.y >= mapCard.y + mapCard.height)
    }
    await directory.evaluate(el => { el.scrollTop = 0 })
  }
  const search = page.getByRole('searchbox')
  assert.equal(await search.getAttribute('placeholder'), 'Ask in your language')
  await search.fill('notebooks')
  await page.locator('#explore-panel article').first().waitFor()
  await search.fill('')
  await categories.waitFor()
  for (const slug of ['grocery', 'stationery', 'construction', 'restaurant']) {
    await categories.locator(`a[href*="category=${slug}"]`).click()
    const badges = page.locator('#explore-panel article .sam-badge')
    await badges.first().waitFor()
    assert.ok((await badges.allTextContents()).every(label => label === slug))
    await filters.getByRole('link', { name: 'All categories' }).click()
    await categories.waitFor()
    assert.equal(await page.locator('#explore-panel').count(), 0)
  }
  console.log('PASS · Explore directory, search and four category destinations')
  const pin = page.locator('a[href*="#shop-"]').first()
  const hash = new URL(await pin.getAttribute('href'), BASE_URL).hash
  await pin.click()
  await page.locator(hash + '[data-picked=true]:focus').waitFor()
  assert.equal(new URL(page.url()).hash, hash)
  assert.ok(await page.locator(hash).evaluate(el => el.getBoundingClientRect().top < innerHeight))
  const serviceRow = page.locator('.sam-map-list-row[href*="#service-"]').first()
  const serviceHash = new URL(await serviceRow.getAttribute('href'), BASE_URL).hash
  await serviceRow.click()
  await page.locator(serviceHash + '[data-picked=true]:focus').waitFor()
  await page.goBack()
  await page.locator(hash + '[data-picked=true]:focus').waitFor()
  await page.goBack()
  await island.waitFor()
  await page.close()

  const service = await fresh()
  await login(service, 'bindery@samatva.local')
  await service.locator('.sam-action-grid a', { hasText: 'Manage business' }).click()
  await service.locator('#services:focus').waitFor()
  assert.equal(new URL(service.url()).hash, '#services')
  assert.equal(new URL(service.url()).searchParams.get('mode'), 'service_provider')
  console.log('PASS · Selected shop and service desk open the correct destinations')
  await service.close()

  const seller = await fresh()
  await login(seller, 'asha@samatva.local', '/merchant')
  await seller.getByRole('tab', { name: /Check delivery/i }).click()
  const rows = seller.locator('.paper-row')
  for (const row of [rows.first(), rows.last()]) {
    await row.locator('select').selectOption('7')
    await row.locator('input').first().fill('12')
  }
  await seller.getByRole('button', { name: /Add row/i }).last().click()
  const sel = rows.last().locator('select')
  await sel.selectOption('8')
  await rows.last().locator('input').first().fill('1')
  assert.match(await seller.locator('.receipt-deltas').innerText(), /Extra on bill.*Tea/i)
  assert.equal(await seller.locator('.sam-pack-compare').count(), 0)
  await sel.selectOption('10')
  await seller.locator('.count').filter({ hasText: /notebook/i }).waitFor()
  await checkChatHistory(seller)
  assert.deepEqual(pageErrors, [])
  assert.deepEqual(external, [])
  console.log('PASS · Unrelated pack stays separate and notebook count renders without a page error')
} finally {
  await browser.close()
}
