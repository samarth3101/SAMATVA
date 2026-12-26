// Open the same disclosure used on phone and desktop, including after a preference change.
export async function profileControl(page, name) {
  const trigger = page.locator('.sam-header-avatar')
  await trigger.waitFor()
  if (await trigger.getAttribute('aria-expanded') !== 'true') await trigger.click()
  const control = page.locator('#sam-profile-panel').getByLabel(name, { exact: true })
  await control.waitFor()
  return control
}
