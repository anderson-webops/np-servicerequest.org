import { expect, test } from '@playwright/test'

test('empty board offers real next actions and keeps the header usable at 320px', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await page.route('**/api/board/items?*', route => route.fulfill({
    json: {
      counts: {
        'all': 0,
        'service-request': 0,
        'item-request': 0,
        'item-lending': 0,
      },
      items: [],
      pagination: {
        page: 1,
        pageSize: 6,
        totalItems: 0,
        totalPages: 1,
        hasNextPage: false,
        hasPreviousPage: false,
      },
    },
  }))
  await page.goto('/')
  await expect(page.getByText('No posts yet')).toBeVisible()
  await expect(page.getByRole('link', { name: 'North Point YSA', exact: true })).toHaveAttribute('href', 'https://northpointysa.com/')
  await expect(page.getByRole('link', { name: 'Borrow an item' })).toBeInViewport()
  await expect(page.getByRole('link', { name: /Hands On Atlanta/ })).toHaveAttribute('href', 'https://volunteer.handsonatlanta.org/')
  const trigger = page.getByRole('button', { name: 'New post' })
  await trigger.click()
  const menu = page.getByRole('banner').getByRole('list')
  await expect(menu).toBeInViewport({ ratio: 1 })
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()

  await page.getByRole('button', { name: 'Filter and sort' }).click()
  await page.getByRole('button', { name: 'Items to lend' }).click()
  await page.keyboard.press('Escape')
  await expect(page.getByText('No posts match these filters.')).toBeVisible()
  await page.getByRole('button', { name: 'Show all posts' }).click()
  await expect(page.getByText('No posts yet')).toBeVisible()
})

test('appearance changes persist across pages and close with Escape', async ({ page }) => {
  await page.goto('/help')
  const trigger = page.getByRole('button', { name: 'Appearance' })
  await trigger.click()
  const panel = page.getByRole('dialog', { name: 'Appearance' })
  await panel.getByRole('button', { name: 'Dark' }).click()
  await panel.getByRole('button', { name: 'Foundry' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme-scheme', 'foundry')
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
  await page.goto('/service-directory')
  await expect(page.locator('html')).toHaveClass(/dark/)
  await expect(page.locator('html')).toHaveAttribute('data-theme-scheme', 'foundry')
})

test('draft restores conditional notification fields and clears without saving defaults', async ({ page }) => {
  await page.goto('/item-request')
  await page.getByLabel('Item needed').fill('Folding table')
  await page.getByLabel('Contact method').selectOption('phone')
  await page.getByLabel('Phone number').fill('404-555-0123')
  await page.getByRole('checkbox', { name: 'Email me when someone replies' }).check()
  await page.getByLabel('Notification email').fill('draft@example.com')
  await page.reload()
  await expect(page.getByLabel('Item needed')).toHaveValue('Folding table')
  await expect(page.getByLabel('Phone number')).toHaveValue('404-555-0123')
  await expect(page.getByLabel('Notification email')).toHaveValue('draft@example.com')
  await page.getByRole('checkbox', { name: 'Email me when someone replies' }).uncheck()
  await expect(page.getByLabel('Notification email')).toHaveCount(0)
  expect(await page.evaluate(() => localStorage.getItem('np_sr_submission_draft:item-request'))).not.toContain('draft@example.com')
  await page.getByRole('button', { name: 'Clear draft' }).click()
  await expect(page.getByLabel('Item needed')).toHaveValue('')
  await page.reload()
  await expect(page.getByLabel('Contact method')).toHaveValue('email')
  await expect(page.getByRole('checkbox', { name: 'Email me when someone replies' })).not.toBeChecked()
  await expect(page.getByRole('button', { name: 'Clear draft' })).toHaveCount(0)
  expect(await page.evaluate(() => localStorage.getItem('np_sr_submission_draft:item-request'))).toBeNull()
})

test('an unaccepted response keeps the draft and never reports a published post', async ({ page }) => {
  await page.route('**/api/submissions/service-request', route => route.fulfill({
    status: 202,
    json: { ok: true, accepted: false },
  }))
  await page.goto('/service-request')
  await page.getByLabel('Project type').selectOption('Cleanup')
  await page.getByLabel('Timing').fill('Saturday morning')
  await page.getByLabel('Location or neighborhood').fill('Roswell')
  await page.getByLabel('Project details').fill('Clear the walking trail.')
  await page.getByLabel('Your name').fill('Test Neighbor')
  await page.getByLabel('Email address').fill('draft@example.com')
  await page.getByRole('button', { name: 'Post service request' }).click()
  await expect(page.getByRole('alert')).toContainText('Your post was not published.')
  await expect(page.getByRole('link', { name: 'View your post' })).toHaveCount(0)
  await page.reload()
  await expect(page.getByLabel('Project details')).toHaveValue('Clear the walking trail.')
})

test('blocked local storage does not turn a published post into a failed submission', async ({ page }) => {
  await page.addInitScript(() => {
    const setItem = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith('np_sr_'))
        throw new DOMException('Storage unavailable', 'QuotaExceededError')
      return setItem.call(this, key, value)
    }
  })
  await page.goto('/item-lending')
  await page.getByLabel('Item to lend').fill('Storage test ladder')
  await page.getByLabel('Condition or notes').fill('New')
  await page.getByLabel('Neighborhood').fill('Atlanta')
  await page.getByLabel('Availability').fill('Weekdays')
  await page.getByLabel('Borrowing guidelines').fill('Return after one day.')
  await page.getByLabel('Your name').fill('Test Lender')
  await page.getByLabel('Email address').fill('lender@example.com')
  await page.getByRole('button', { name: 'Post lending offer' }).click()
  await expect(page.getByText('Lending offer posted.')).toBeVisible()
  await expect(page.getByText(/until the page reloads/)).toBeVisible()
  await page.getByRole('link', { name: 'View your post' }).click()
  await expect(page.getByRole('button', { name: 'Mark fulfilled' })).toBeVisible()
  await page.getByRole('button', { name: 'Mark fulfilled' }).click()
  await expect(page.getByRole('button', { name: 'Reopen post' })).toBeVisible()
  await page.goto('/?q=Storage%20test%20ladder&openOnly=true')
  await expect(page.getByText('No posts match this search yet.')).toBeVisible()
  await page.getByRole('button', { name: /Clear open posts only/ }).click()
  await expect(page.getByRole('link', { name: /Storage test ladder/ })).toBeVisible()
})
