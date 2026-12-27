// 웹 로그인 화면에서 이메일 칸을 연다 — 처음에는 Zalo·Google·이메일 단추만 보인다(src/pages/Login.tsx).
export async function openEmailLogin(page) {
  const input = page.locator('input[type="email"]'), button = page.locator('.login-page__email')
  await input.or(button).first().waitFor({ state: 'visible', timeout: 30000 })
  if (await button.count()) await button.click()
  await input.waitFor({ state: 'visible', timeout: 10000 })
}
