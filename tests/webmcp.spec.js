import { test, expect } from '@playwright/test'

const toolName = 'demo-grid_grid_component_tools'

async function execute(page, args) {
  return page.evaluate(
    async ({ toolName, args }) => {
      const tool = (await document.modelContext.getTools()).find(({ name }) => name === toolName)
      const response = await document.modelContext.executeTool(tool, JSON.stringify(args))
      return typeof response === 'string' ? JSON.parse(response) : response
    },
    { toolName, args }
  )
}

async function rows(page) {
  const result = await execute(page, { getTableData: true })
  return JSON.parse(result.content[0].text)
}

test.beforeEach(async ({ page }) => {
  await page.goto('./')
  await page.getByRole('button', { name: 'TinyGrid 表格控制' }).click()
  await expect(page.getByRole('heading', { name: '表格工具调用' })).toBeVisible()
  await expect(page.getByRole('status')).toContainText('WebMCP 已就绪')
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('npm packages discover tools and read grid columns and data', async ({ page }) => {
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.getByRole('button', { name: '列出工具', exact: true }).click()
  await expect(page.getByTestId('result')).toContainText(toolName)
  await page.getByRole('button', { name: '读取列', exact: true }).click()
  await expect(page.getByTestId('result')).toContainText('company')
  await page.getByRole('button', { name: '读取数据', exact: true }).click()
  await expect(page.getByTestId('result')).toContainText('TinyVue')
  expect(await rows(page)).toHaveLength(3)
  expect(errors).toEqual([])
})

test('WebMCP selects, inserts, updates and removes actual grid rows', async ({ page }) => {
  await page.getByRole('button', { name: '全选', exact: true }).click()
  await expect(page.locator('.tiny-grid-body__row.row__selected')).toHaveCount(3)
  await page.getByRole('button', { name: '取消全选', exact: true }).click()
  await expect(page.locator('.tiny-grid-body__row.row__selected')).toHaveCount(0)
  await page.getByRole('button', { name: '插入行', exact: true }).click()
  await expect(page.getByRole('cell', { name: 'MCP 新增公司', exact: true })).toBeVisible()
  const data = await rows(page)
  expect(data).toHaveLength(4)
  const inserted = data.find(({ company }) => company === 'MCP 新增公司')
  expect(inserted._RID).toBeTruthy()
  await execute(page, { updateRow: { _RID: inserted._RID, city: '成都' } })
  await expect(page.getByRole('cell', { name: '成都', exact: true })).toBeVisible()
  await execute(page, { removeRow: { _RID: inserted._RID } })
  await expect(page.getByRole('cell', { name: 'MCP 新增公司', exact: true })).toHaveCount(0)
  expect(await rows(page)).toHaveLength(3)
})

test('invalid input reports an error and subsequent calls recover', async ({ page }) => {
  await page.locator('#arguments').fill('{"unknownOperation":true}')
  await page.getByRole('button', { name: '调用工具', exact: true }).click()
  await expect(page.getByRole('alert')).toBeVisible()
  await page.getByRole('button', { name: '读取数据', exact: true }).click()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(page.getByTestId('result')).toContainText('TinyVue')
})
