import { test, expect } from '@playwright/test'

for (const viewport of [
  { width: 1440, height: 1000 },
  { width: 390, height: 844 }
]) {
  test(`responsive layout and top navigation at ${viewport.width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport)
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto('./')
    await expect(page).toHaveTitle('TinyVue AI 能力示例')

    // Default scene is TinyForm, TinyTree is removed
    await expect(page.getByRole('heading', { name: '复杂表单 AI 填充' })).toBeVisible()
    await expect(page.getByRole('status')).toContainText('WebMCP 已就绪')
    await expect(page.getByText('TinyTree')).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
      true
    )

    if (viewport.width >= 1040) {
      const formCanvasBox = await page.locator('.canvas-panel').boundingBox()
      const formMcpBox = await page.locator('.mcp-panel').boundingBox()
      expect(formCanvasBox.x + formCanvasBox.width).toBeLessThan(formMcpBox.x)
      expect(Math.abs(formCanvasBox.y - formMcpBox.y)).toBeLessThan(4)
    }

    await page.screenshot({
      path: testInfo.outputPath(`layout-form-${viewport.width}.png`),
      fullPage: true
    })

    // Switch via top navigation to TinyGrid and verify left-right split & tool stability
    await page.getByRole('button', { name: 'TinyGrid 表格控制' }).click()
    await expect(page.getByRole('heading', { name: '表格工具调用' })).toBeVisible()
    await expect(page.getByRole('status')).toContainText('WebMCP 已就绪')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
      true
    )

    const toolsAfterFirstSwitch = await page.evaluate(async () =>
      (await document.modelContext.getTools()).map(({ name }) => name)
    )

    if (viewport.width >= 1040) {
      const gridCanvasBox = await page.locator('.canvas-panel').boundingBox()
      const gridMcpBox = await page.locator('.mcp-panel').boundingBox()
      expect(gridCanvasBox.x + gridCanvasBox.width).toBeLessThan(gridMcpBox.x)
      expect(Math.abs(gridCanvasBox.y - gridMcpBox.y)).toBeLessThan(4)
    }

    await page.getByRole('button', { name: '读取数据', exact: true }).click()
    await expect(page.getByTestId('result')).toContainText('TinyVue')

    // Switch back and forth to confirm KeepAlive causes no duplicate tools
    await page.getByRole('button', { name: 'TinyForm 表单填充' }).click()
    await page.getByRole('button', { name: 'TinyGrid 表格控制' }).click()
    expect(
      await page.evaluate(async () =>
        (await document.modelContext.getTools()).map(({ name }) => name)
      )
    ).toEqual(toolsAfterFirstSwitch)

    expect(errors).toEqual([])
    await page.screenshot({
      path: testInfo.outputPath(`layout-grid-${viewport.width}.png`),
      fullPage: true
    })
  })
}
