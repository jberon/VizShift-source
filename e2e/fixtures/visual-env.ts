// Shared by the isolated visual app process and its Playwright requests.
// Keeping this test-only credential in one module prevents the parent
// workspace's real gate password from becoming a visual-baseline input.
export const VISUAL_E2E_GATE_PASSWORD = "vizshift";