import { test, expect } from '@playwright/test'

for (const viewport of [
  { width: 1440, height: 1000 },
  { width: 390, height: 844 }
]) {
  test(`responsive layout and navigation at ${viewport.width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport)
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto('./')
    await expect(page).toHaveTitle('TinyVue AI 能力示例')
    await expect(page.getByRole('status')).toContainText('WebMCP 已就绪')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
      true
    )
    const initial = await page.evaluate(async () =>
      (await document.modelContext.getTools()).map(({ name }) => name)
    )
    if (viewport.width < 960) {
      await page.getByRole('button', { name: '切换场景导航抽屉' }).click()
      await expect(page.getByRole('button', { name: '关闭场景导航' })).toBeVisible()
      await page.keyboard.press('Shift+Tab')
      await expect(page.getByRole('button', { name: /TinyForm 表单填充/ })).toBeFocused()
      await page.keyboard.press('Tab')
      await expect(page.getByRole('button', { name: '关闭场景导航' })).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(page.getByRole('button', { name: '关闭场景导航' })).not.toBeVisible()
      await expect(page.getByRole('button', { name: '切换场景导航抽屉' })).toBeFocused()
      await page.getByRole('button', { name: '切换场景导航抽屉' }).click()
      await page.setViewportSize({ width: 1100, height: 844 })
      await expect(page.getByRole('button', { name: '关闭场景导航' })).not.toBeVisible()
      await expect(page.locator('body')).not.toHaveCSS('overflow', 'hidden')
      await page.setViewportSize(viewport)
    } else {
      await page.getByRole('button', { name: '收起侧边导航' }).click()
      await page.getByRole('button', { name: '展开侧边导航' }).click()
    }
    expect(
      await page.evaluate(async () =>
        (await document.modelContext.getTools()).map(({ name }) => name)
      )
    ).toEqual(initial)
    await page.getByRole('button', { name: '读取数据', exact: true }).click()
    await expect(page.getByTestId('result')).toContainText('TinyVue')
    if (viewport.width >= 1080) {
      const canvasBox = await page.locator('.canvas-panel').boundingBox()
      const mcpBox = await page.locator('.mcp-panel').boundingBox()
      expect(canvasBox.x + canvasBox.width).toBeLessThan(mcpBox.x)
      expect(Math.abs(canvasBox.y - mcpBox.y)).toBeLessThan(4)
    }
    expect(errors).toEqual([])
    await page.screenshot({
      path: testInfo.outputPath(`layout-${viewport.width}.png`),
      fullPage: true
    })

    // Also verify Form AI scene left-right split layout & zero horizontal overflow
    if (viewport.width < 960) {
      await page.getByRole('button', { name: '切换场景导航抽屉' }).click()
    }
    await page.getByRole('button', { name: /TinyForm 表单填充/ }).click()
    await expect(page.getByRole('heading', { name: /复杂表单 AI 填充/ })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
      true
    )
    if (viewport.width >= 1080) {
      const formCanvasBox = await page.locator('.canvas-panel').boundingBox()
      const formMcpBox = await page.locator('.mcp-panel').boundingBox()
      expect(formCanvasBox.x + formCanvasBox.width).toBeLessThan(formMcpBox.x)
      expect(Math.abs(formCanvasBox.y - formMcpBox.y)).toBeLessThan(4)
    }
    await page.screenshot({
      path: testInfo.outputPath(`layout-form-${viewport.width}.png`),
      fullPage: true
    })
  })
}
