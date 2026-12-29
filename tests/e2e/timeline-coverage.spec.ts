import { expect, test } from '@playwright/test'
import { fixtureData, monthlyRequests } from '../fixtures/browser-data'
import { failMonth, recoverMonth } from './support/page-state'

test('long periods preserve verified matches when an older request fails and retry resumes', async ({
  page,
}) => {
  await fixtureData(page)
  const requests = monthlyRequests(page)
  await failMonth(page, '2026-11')
  await page.goto('./?year=2026')
  await expect(page.getByText('Could not load all requested data.')).toBeVisible()
  await expect(page.getByRole('link', { name: 'December activity' })).toBeVisible()
  await expect(page.getByText('Source coverage is incomplete.')).toBeVisible()
  await expect(page.getByText('End of available results.')).toHaveCount(0)
  expect(requests).toEqual(['2026/2026-12.json', '2026/2026-11.json'])
  await recoverMonth(page, '2026-11')
  await page.getByRole('button', { name: 'Retry' }).click()
  await expect(page.getByText('End of available results.')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Seed opening' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'December activity' })).toBeVisible()
  expect(requests).toEqual([
    '2026/2026-12.json',
    '2026/2026-11.json',
    '2026/2026-11.json',
    '2026/2026-10.json',
  ])
})

test('distinguishes consulted empty, unimported and partial data in Portuguese', async ({
  page,
}) => {
  await fixtureData(page)
  await page.goto('pt/?month=2026-10')
  await expect(
    page.getByText('Nenhum evento registrado nos dados consultados.'),
  ).toBeVisible()
  await page.getByText('Cobertura das fontes', { exact: true }).click()
  await expect(page.getByText('2026-10 · Fonte consultada')).toBeVisible()
  await page.goto('pt/?month=2026-09')
  await expect(page.getByText('Nenhuma cobertura de fonte registrada.')).toBeVisible()
  await page.getByText('Cobertura das fontes', { exact: true }).click()
  await expect(page.getByText('2026-09 · Não importado')).toBeVisible()
  await page.goto('pt/?month=2026-12')
  await expect(page.getByText('A cobertura das fontes está incompleta.')).toBeVisible()
  await expect(page.getByRole('link', { name: 'December activity' })).toBeVisible()
})

test('shows a recent synchronization delay without warning about retained historical months', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-12-23T12:00:00Z'))
  await fixtureData(page)
  await page.goto('./?month=2026-11')
  await expect(page.getByRole('link', { name: 'Seed opening' })).toBeVisible()
  await expect(page.getByText('Recent synchronization may be delayed')).toHaveCount(0)
  await page.goto('./?month=2026-12')
  await expect(page.getByRole('link', { name: 'December activity' })).toBeVisible()
  await expect(page.getByText('Recent synchronization may be delayed')).toBeVisible()
})
