import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { decrypt } from "../src/format/crypto";

const next = (page: Page) => page.getByRole("button", { name: /^Next:/ }).click();

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker;
  });
});

async function startNamed(page: Page, org: string) {
  await page.goto("./");
  await page.getByRole("button", { name: "Full crown-jewel assessment" }).click();
  await page.getByLabel("Organisation name").fill(org);
  await next(page);
}

async function setPassphrase(page: Page, pass: string) {
  await page.getByRole("button", { name: "Protect with a passphrase" }).click();
  await page.locator("#start-pass").fill(pass);
  await page.locator("#start-confirm").fill(pass);
  await page.getByRole("button", { name: "Apply passphrase" }).click();
  await expect(page.getByText(/Protected with a passphrase/)).toBeVisible();
}

test("passphrase encrypts localStorage; reload unlocks; wrong passphrase fails cleanly", async ({ page }) => {
  await page.goto("./");
  await setPassphrase(page, "test-pass-1234");
  await page.getByRole("button", { name: "Full crown-jewel assessment" }).click();
  const before = await page.evaluate(() => localStorage.getItem("crownguard:v1"));
  await page.getByLabel("Organisation name").fill("Encrypted Org Pty Ltd");
  await next(page);

  // PBKDF2 encrypt is async; wait until a *new* envelope is written after the org name change.
  await expect
    .poll(async () => {
      const raw = await page.evaluate(() => localStorage.getItem("crownguard:v1"));
      if (!raw || raw === before) return "pending";
      if (raw.includes("Encrypted Org")) return "plaintext";
      try {
        const j = JSON.parse(raw);
        return j.crownguardEncrypted === 1 ? "envelope" : "other";
      } catch {
        return "bad-json";
      }
    })
    .toBe("envelope");

  const stored = await page.evaluate(() => localStorage.getItem("crownguard:v1"));
  expect(stored).not.toContain("Encrypted Org");
  expect(stored).not.toContain('"answers"');
  await expect(page.getByRole("status").filter({ hasText: /Saved in this browser.*encrypted/ })).toBeVisible();
  await expect(page.getByText("Local protection incomplete.", { exact: false })).toHaveCount(0);

  await page.reload();
  await expect(page.getByRole("heading", { name: "Enter passphrase" })).toBeVisible();
  const unlockInput = page.getByLabel("Passphrase");
  await unlockInput.fill("wrong-passphrase");
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(page.getByRole("alert")).toContainText(/Wrong passphrase|damaged/i);
  await expect(unlockInput).toHaveAttribute("aria-invalid", "true");
  await expect(unlockInput).toHaveAttribute("aria-describedby", "unlock-pass-error");
  await expect(unlockInput).toBeFocused();
  await expect(page.getByLabel("Organisation name")).toHaveCount(0);

  await unlockInput.fill("test-pass-1234");
  await expect(unlockInput).not.toHaveAttribute("aria-invalid", "true");
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(page.getByText("Welcome back")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Encrypted Org Pty Ltd" })).toBeVisible();
  await page.getByRole("button", { name: "Continue where you left off" }).click();
  // Progress was on Environment after Next; open Organisation to confirm the name restored.
  await page.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: /Organisation/ }).click();
  await expect(page.getByLabel("Organisation name")).toHaveValue("Encrypted Org Pty Ltd");
});

test("passphrase mismatch sets aria-invalid, links the alert and focuses confirm", async ({ page }) => {
  await page.goto("./");
  await page.getByRole("button", { name: "Protect with a passphrase" }).click();
  const pass = page.locator("#start-pass");
  const confirm = page.locator("#start-confirm");
  await pass.fill("first-pass-1234");
  await confirm.fill("other-pass-5678");
  await page.getByRole("button", { name: "Apply passphrase" }).click();
  await expect(page.locator("#start-error")).toHaveText("Passphrases do not match.");
  await expect(confirm).toHaveAttribute("aria-invalid", "true");
  await expect(confirm).toHaveAttribute("aria-describedby", "start-error");
  await expect(confirm).toBeFocused();
  await confirm.fill("first-pass-1234");
  await expect(page.locator("#start-error")).toHaveCount(0);
  await expect(confirm).not.toHaveAttribute("aria-invalid", "true");
});

test("encrypted save and open round trip", async ({ page }) => {
  await page.goto("./");
  await setPassphrase(page, "file-pass-5678");
  await page.getByRole("button", { name: "Full crown-jewel assessment" }).click();
  await page.getByLabel("Organisation name").fill("Secret Crown Co");
  await next(page);

  const dl = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save file" }).click();
  const download = await dl;
  const path = await download.path();
  const text = await readFile(path!, "utf8");
  expect(text).not.toContain("Secret Crown Co");
  expect(JSON.parse(text).crownguardEncrypted).toBe(1);
  const secondDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save file" }).click();
  const secondText = await readFile(await (await secondDownload).path(), "utf8");
  expect(JSON.parse(secondText).salt).not.toBe(JSON.parse(text).salt);
  expect(JSON.parse(secondText).iv).not.toBe(JSON.parse(text).iv);
  expect(JSON.parse(await decrypt(JSON.parse(secondText), "file-pass-5678")).org.name).toBe("Secret Crown Co");

  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Remove from this browser" }).click();
  await expect(page.getByRole("heading", { name: "What would you like to do?" })).toBeVisible();

  await page.getByTestId("import-input").setInputFiles(path!);
  await expect(page.getByText(/protected with a passphrase/i)).toBeVisible();
  const fileUnlockInput = page.getByLabel(/Passphrase for this file/);
  await fileUnlockInput.fill("wrong");
  await page.getByRole("button", { name: "Unlock file" }).click();
  await expect(page.getByRole("alert")).toContainText(/Wrong passphrase|damaged/i);
  await expect(fileUnlockInput).toHaveAttribute("aria-invalid", "true");
  await expect(fileUnlockInput).toHaveAttribute("aria-describedby", "file-unlock-error");
  await expect(fileUnlockInput).toBeFocused();
  await expect(page.getByLabel("Organisation name")).toHaveCount(0);

  await fileUnlockInput.fill("file-pass-5678");
  await expect(fileUnlockInput).not.toHaveAttribute("aria-invalid", "true");
  await page.getByRole("button", { name: "Unlock file" }).click();
  await expect(page.getByText(/Opened Secret Crown Co/)).toBeVisible();
  // File was saved on the Environment step; jump back to confirm the org name restored.
  await page.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: /Organisation/ }).click();
  await expect(page.getByLabel("Organisation name")).toHaveValue("Secret Crown Co");
});

// The file is frozen: written once by the build at 0e5fdf0 and never regenerated. The passphrase is public and synthetic.
test("a passphrase-protected file saved by an earlier build still opens", async ({ page }) => {
  await page.goto("./");
  await page.getByTestId("import-input").setInputFiles("e2e/fixtures/encrypted-file-v1.json");
  await expect(page.getByText(/protected with a passphrase/i)).toBeVisible();
  await page.getByLabel(/Passphrase for this file/).fill("crownguard-public-fixture-passphrase");
  await page.getByRole("button", { name: "Unlock file" }).click();
  await expect(page.getByText(/Opened Schema Five Co\. Picking up at/)).toBeVisible();
  await page.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: /Organisation/ }).click();
  await expect(page.getByLabel("Organisation name")).toHaveValue("Schema Five Co");
});

test("no-persistence reload leaves no assessment in localStorage or sessionStorage", async ({ page }) => {
  await page.goto("./");
  page.once("dialog", (d) => d.accept());
  await page.getByLabel(/Don't keep this assessment in this browser/).check();
  await page.getByRole("button", { name: "Full crown-jewel assessment" }).click();
  await page.getByLabel("Organisation name").fill("Ephemeral Co");
  await next(page);

  expect(await page.evaluate(() => localStorage.getItem("crownguard:v1"))).toBeNull();
  expect(await page.evaluate(() => localStorage.getItem("crownguard:v1:ephemeral"))).toBe("1");
  expect(await page.evaluate(() => sessionStorage.length)).toBe(0);

  await page.reload();
  await expect(page.getByText("Welcome back")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "What would you like to do?" })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("crownguard:v1"))).toBeNull();
  expect(await page.evaluate(() => localStorage.getItem("crownguard:v1:ephemeral"))).toBe("1");
  expect(await page.evaluate(() => sessionStorage.length)).toBe(0);
});

for (const kind of ["plaintext", "encrypted"]) {
  test(`leaving ephemeral mode restores ${kind} recovery without an active passphrase`, async ({ page }) => {
    const raw = kind === "plaintext" ? "{original recovery\r\n" : await readFile("e2e/fixtures/encrypted-progress-v1.json", "utf8");
    await page.goto("./");
    await page.evaluate((value) => localStorage.setItem("crownguard:v1:unreadable", value), raw);
    await page.reload();
    const downloadButton = page.getByRole("button", { name: "Download the unreadable data" });
    await expect(downloadButton).toBeVisible();
    page.once("dialog", (dialog) => dialog.accept());
    const ephemeral = page.getByLabel(/Don't keep this assessment in this browser/);
    await ephemeral.check();
    await expect(downloadButton).toBeEnabled();
    expect(await page.evaluate(() => localStorage.getItem("crownguard:v1:unreadable"))).toBeNull();
    await ephemeral.uncheck();
    await expect.poll(() => page.evaluate(() => localStorage.getItem("crownguard:v1:unreadable"))).toBe(raw);
    await page.reload();
    const download = page.waitForEvent("download");
    await downloadButton.click();
    expect(await readFile(await (await download).path(), "utf8")).toBe(raw);
  });
}

test("Remove from this browser clears the storage key", async ({ page }) => {
  await startNamed(page, "Wipe Me Co");
  await expect
    .poll(async () => page.evaluate(() => localStorage.getItem("crownguard:v1") !== null))
    .toBe(true);

  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Remove from this browser" }).click();
  await expect(page.getByRole("heading", { name: "What would you like to do?" })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("crownguard:v1"))).toBeNull();
  await page.reload();
  await expect(page.getByText("Welcome back")).toHaveCount(0);
});


test("protection stays pending until encryption completes", async ({ page }) => {
  await page.goto("./");
  await page.evaluate(() => localStorage.setItem("crownguard:v1", "{private raw"));
  await page.reload();
  await expect(page.getByRole("button", { name: "Download the unreadable data" })).toBeVisible();
  await page.evaluate(() => {
    const original = crypto.subtle.encrypt.bind(crypto.subtle);
    const w = window as unknown as { releaseEncryption: () => void; encryptionStarted: boolean };
    const gate = new Promise<void>((resolve) => { w.releaseEncryption = resolve; });
    crypto.subtle.encrypt = async (...args: Parameters<SubtleCrypto["encrypt"]>) => {
      w.encryptionStarted = true;
      await gate;
      return original(...args);
    };
  });
  await page.getByRole("button", { name: "Protect with a passphrase" }).click();
  await page.locator("#start-pass").fill("pending-pass-1234");
  await page.locator("#start-confirm").fill("pending-pass-1234");
  await page.getByRole("button", { name: "Apply passphrase" }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { encryptionStarted: boolean }).encryptionStarted)).toBe(true);
  await expect(page.getByText("Updating protection…", { exact: true }).first()).toBeVisible();
  await expect(page.getByText(/^Protected with a passphrase/)).toHaveCount(0);
  await page.evaluate(() => (window as unknown as { releaseEncryption: () => void }).releaseEncryption());
  await expect(page.getByText(/^Protected with a passphrase/)).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("crownguard:v1:unreadable")!).crownguardEncrypted)).toBe(1);
});


test("recovery download uses protected current bytes before and after reload; change and clear retain original key", async ({ page }) => {
  const raw = "  {private original 秘密\r\n";
  await page.goto("./");
  await page.evaluate((value) => localStorage.setItem("crownguard:v1", value), raw);
  await page.reload();
  await expect(page.getByRole("button", { name: "Download the unreadable data" })).toBeVisible();
  await setPassphrase(page, "original-passphrase");
  const backup = await page.evaluate(() => localStorage.getItem("crownguard:v1:unreadable"));
  expect(await decrypt(JSON.parse(backup!), "original-passphrase")).toBe(raw);
  for (const reload of [false, true]) {
    if (reload) await page.reload();
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download the unreadable data" }).click();
    expect(await readFile(await (await download).path(), "utf8")).toBe(backup);
  }
  await page.getByLabel("Passphrase").fill("original-passphrase");
  await page.getByRole("button", { name: "Unlock", exact: true }).click();
  await page.getByRole("button", { name: "Change passphrase" }).click();
  await page.locator("#resume-pass, #start-pass").fill("changed-passphrase");
  await page.locator("#resume-confirm, #start-confirm").fill("changed-passphrase");
  await page.getByRole("button", { name: "Apply passphrase" }).click();
  await expect(page.getByText(/^Protected with a passphrase/)).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("crownguard:v1:unreadable"))).toBe(backup);
  page.once("dialog", async (dialog) => {
    expect(dialog.message()).toContain("original passphrase");
    await dialog.accept();
  });
  await page.getByRole("button", { name: "Remove protection", exact: true }).click();
  await expect(page.getByRole("button", { name: "Protect with a passphrase" })).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("crownguard:v1")!).state)).toBeTruthy();
  expect(await page.evaluate(() => localStorage.getItem("crownguard:v1:unreadable"))).toBe(backup);
  await expect(decrypt(JSON.parse(backup!), "changed-passphrase")).rejects.toThrow();
});

test("backup quota failure stays visible and retries without losing recovery", async ({ page }) => {
  await page.goto("./");
  await page.evaluate(() => localStorage.setItem("crownguard:v1", "{original"));
  await page.reload();
  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === "crownguard:v1:unreadable") throw new DOMException("quota", "QuotaExceededError");
      original.call(this, key, value);
    };
    (window as unknown as { restoreStorage: () => void }).restoreStorage = () => { Storage.prototype.setItem = original; };
  });
  await page.getByRole("button", { name: "Protect with a passphrase" }).click();
  await page.locator("#start-pass").fill("retry-passphrase");
  await page.locator("#start-confirm").fill("retry-passphrase");
  await page.getByRole("button", { name: "Apply passphrase" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Protection is incomplete" })).toBeVisible();
  await expect(page.getByText(/^Protected with a passphrase/)).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("crownguard:v1:unreadable"))).toBe("{original");
  await expect(page.getByText(/Unprotected raw recovery data/)).toBeVisible();
  await page.evaluate(() => (window as unknown as { restoreStorage: () => void }).restoreStorage());
  await page.getByRole("button", { name: "Apply passphrase" }).click();
  await expect(page.getByText(/^Protected with a passphrase/)).toBeVisible();
});


test("forget during pending protection cannot restore a key or recovery copy", async ({ page }) => {
  await page.goto("./");
  await page.evaluate(() => localStorage.setItem("crownguard:v1", "{forgotten raw"));
  await page.reload();
  await page.evaluate(() => {
    const original = crypto.subtle.encrypt.bind(crypto.subtle);
    const w = window as unknown as { releaseEncryption: () => void; finished: number; started: number };
    w.finished = 0;
    w.started = 0;
    const gate = new Promise<void>((resolve) => { w.releaseEncryption = resolve; });
    crypto.subtle.encrypt = async (...args: Parameters<SubtleCrypto["encrypt"]>) => {
      w.started++;
      await gate;
      try { return await original(...args); } finally { w.finished++; }
    };
  });
  await page.getByRole("button", { name: "Protect with a passphrase" }).click();
  await page.locator("#start-pass").fill("forgotten-passphrase");
  await page.locator("#start-confirm").fill("forgotten-passphrase");
  await page.getByRole("button", { name: "Apply passphrase" }).click();
  await expect(page.getByText("Updating protection…", { exact: true }).first()).toBeVisible();
  // Unmount the form, then explicitly forget while its crypto is still pending.
  await page.getByRole("button", { name: "Full crown-jewel assessment" }).click();
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Remove from this browser" }).click();
  await page.evaluate(() => (window as unknown as { releaseEncryption: () => void }).releaseEncryption());
  await expect.poll(() => page.evaluate(() => {
    const w = window as unknown as { started: number; finished: number };
    return w.finished > 0 && w.finished === w.started;
  })).toBe(true);
  await expect(page.getByRole("button", { name: "Protect with a passphrase" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Download the unreadable data" })).toHaveCount(0);
  expect(await page.evaluate(() => [localStorage.getItem("crownguard:v1"), localStorage.getItem("crownguard:v1:unreadable")])).toEqual([null, null]);
});


interface BurstProbe {
  releases: (() => void)[];
  restore: () => void;
  derived: number;
  encrypted: number;
  writes: number;
  gate: boolean;
  started: number;
  samples: number[];
}

test("protected typing coalesces gated organisation and note edits, then reloads the latest state", async ({ page, browser }) => {
  page.setDefaultTimeout(10_000);
  await page.goto("./");
  await setPassphrase(page, "typing-passphrase");
  await page.getByRole("button", { name: "Full crown-jewel assessment" }).click();
  await page.getByLabel("Organisation name").fill("Before burst");
  await next(page);
  await page.getByRole("checkbox", { name: /Microsoft 365/ }).check();
  await next(page);
  await page.getByRole("button", { name: /^Add crown jewel:/ }).first().click();
  await page.getByRole("button", { name: "Save crown jewel" }).click();
  await next(page);
  await page.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: /Organisation/ }).click();
  const saved = page.getByRole("status").filter({ hasText: /Saved in this browser.*encrypted/ });
  await expect(saved).toBeVisible();
  const before = await page.evaluate(() => localStorage.getItem("crownguard:v1"));
  await page.evaluate(() => {
    const derive = crypto.subtle.deriveKey.bind(crypto.subtle);
    const encrypt = crypto.subtle.encrypt.bind(crypto.subtle);
    const set = Storage.prototype.setItem;
    const probe: BurstProbe = { releases: [], restore: () => {}, derived: 0, encrypted: 0, writes: 0, gate: true, started: 0, samples: [] };
    (window as unknown as { burst: BurstProbe }).burst = probe;
    const gates = Array.from({ length: 2 }, () => new Promise<void>((resolve) => probe.releases.push(resolve)));
    crypto.subtle.deriveKey = async (...args: Parameters<SubtleCrypto["deriveKey"]>) => {
      const index = probe.derived++;
      probe.started = performance.now();
      if (probe.gate) await gates[index];
      return derive(...args);
    };
    crypto.subtle.encrypt = async (...args: Parameters<SubtleCrypto["encrypt"]>) => { probe.encrypted++; return encrypt(...args); };
    Storage.prototype.setItem = function (key, value) {
      set.call(this, key, value);
      if (key === "crownguard:v1") { probe.writes++; if (!probe.gate) probe.samples.push(performance.now() - probe.started); }
    };
    probe.restore = () => { crypto.subtle.deriveKey = derive; crypto.subtle.encrypt = encrypt; Storage.prototype.setItem = set; };
  });
  let noteLabel: string;
  try {
    await page.getByLabel("Organisation name").fill("Leading");
    await expect.poll(() => page.evaluate(() => (window as unknown as { burst: BurstProbe }).burst.derived)).toBe(1);
    await page.getByLabel("Organisation name").fill("");
    await page.getByLabel("Organisation name").pressSequentially("Latest typing Co");
    await page.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: /Controls/ }).click();
    await page.getByText("Why this matters and what good looks like", { exact: true }).first().click();
    const note = page.getByRole("textbox", { name: /^Notes for the report on/ }).first();
    noteLabel = (await note.getAttribute("aria-label"))!;
    await note.pressSequentially("Latest note");
    expect(await page.evaluate(() => (window as unknown as { burst: BurstProbe }).burst.derived)).toBe(1);
    await page.evaluate(() => (window as unknown as { burst: BurstProbe }).burst.releases[0]());
    await expect.poll(() => page.evaluate(() => (window as unknown as { burst: BurstProbe }).burst.derived)).toBe(2);
    expect(await page.evaluate(() => localStorage.getItem("crownguard:v1"))).toBe(before);
    await expect(page.getByRole("status").filter({ hasText: "Updating protection" })).toBeVisible();
    await page.evaluate(() => (window as unknown as { burst: BurstProbe }).burst.releases[1]());
    await expect(saved).toBeVisible();
    const counts = await page.evaluate(() => { const p = (window as unknown as { burst: BurstProbe }).burst; return [p.derived, p.encrypted, p.writes]; });
    expect(counts).toEqual([2, 2, 1]);
    const raw = await page.evaluate(() => localStorage.getItem("crownguard:v1"));
    const value = JSON.parse(await decrypt(JSON.parse(raw!), "typing-passphrase"));
    expect(value.version).toBe(4);
    expect(value.state.assessment.org.name).toBe("Latest typing Co");
    expect(value.state.assessment.notes[noteLabel.replace("Notes for the report on ", "")]).toBe("Latest note");
    // Descriptive real-browser sequential timings, excluding the deliberately gated burst.
    await page.evaluate(() => { (window as unknown as { burst: BurstProbe }).burst.gate = false; });
    for (let i = 0; i < 5; i++) { await note.fill(`Spaced note ${i}`); await expect(saved).toBeVisible(); }
    const samples = await page.evaluate(() => (window as unknown as { burst: BurstProbe }).burst.samples);
    expect(samples).toHaveLength(5);
    console.info(JSON.stringify({ browser: browser.version(), environment: "local production web build, sequential note edits, derive entry to localStorage commit", milliseconds: samples }));
  } finally {
    await page.evaluate(() => { const p = (window as unknown as { burst: BurstProbe }).burst; p.releases.forEach((release) => release()); p.restore(); });
  }
  await page.reload();
  await page.getByLabel("Passphrase").fill("typing-passphrase");
  await page.getByRole("button", { name: "Unlock", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Latest typing Co" })).toBeVisible();
  await page.getByRole("button", { name: "Continue where you left off" }).click();
  await page.getByText("Why this matters and what good looks like", { exact: true }).first().click();
  await expect(page.getByRole("textbox", { name: noteLabel, exact: true })).toHaveValue("Spaced note 4");
});

test("passphrase form manages focus on open, Escape, validation error, apply and cancel", async ({ page }) => {
  await page.goto("./");
  const protectBtn = page.getByRole("button", { name: "Protect with a passphrase" });
  await protectBtn.click();
  const pass = page.locator("#start-pass");
  const confirm = page.locator("#start-confirm");
  await expect(pass).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(protectBtn).toBeFocused();

  await protectBtn.click();
  await expect(pass).toBeFocused();
  await pass.fill("short");
  await confirm.fill("short");
  await page.getByRole("button", { name: "Apply passphrase" }).click();
  await expect(page.locator("#start-error")).toHaveText("Use at least 8 characters.");
  await expect(pass).toHaveAttribute("aria-invalid", "true");
  await expect(pass).toBeFocused();

  await pass.fill("focus-pass-1234");
  await confirm.fill("focus-pass-1234");
  await page.getByRole("button", { name: "Apply passphrase" }).click();
  const changeBtn = page.getByRole("button", { name: "Change passphrase" });
  await expect(changeBtn).toBeVisible();
  await expect(changeBtn).toBeFocused();

  await changeBtn.click();
  await expect(pass).toBeFocused();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(changeBtn).toBeFocused();
});

test("cancelling an encrypted file unlock via Escape or Cancel restores focus cleanly", async ({ page }) => {
  await page.goto("./");
  const openFileBtn = page.getByRole("button", { name: "Open file", exact: true });
  await page.getByTestId("import-input").setInputFiles("e2e/fixtures/encrypted-file-v1.json");
  const fileUnlockInput = page.getByLabel(/Passphrase for this file/);
  await expect(fileUnlockInput).toBeVisible();
  await expect(fileUnlockInput).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(fileUnlockInput).toHaveCount(0);
  await expect(page.getByText(/protected with a passphrase/i)).toHaveCount(0);
  await expect(openFileBtn).toBeFocused();

  const openSavedBtn = page.getByRole("button", { name: "Open saved file", exact: true });
  const chooser = page.waitForEvent("filechooser");
  await openSavedBtn.click();
  await (await chooser).setFiles("e2e/fixtures/encrypted-file-v1.json");
  await expect(fileUnlockInput).toBeVisible();
  await expect(fileUnlockInput).toBeFocused();

  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(fileUnlockInput).toHaveCount(0);
  await expect(openSavedBtn).toBeFocused();
});

test("UnlockCard disables Remove from this browser while unlocking", async ({ page }) => {
  await page.goto("./");
  await setPassphrase(page, "unlock-busy-1234");
  await page.getByRole("button", { name: "Full crown-jewel assessment" }).click();
  const before = await page.evaluate(() => localStorage.getItem("crownguard:v1"));
  await page.getByLabel("Organisation name").fill("Riverbend Health");
  await next(page);
  await expect
    .poll(async () => {
      const raw = await page.evaluate(() => localStorage.getItem("crownguard:v1"));
      if (!raw || raw === before) return 0;
      try {
        return JSON.parse(raw).crownguardEncrypted ?? 0;
      } catch {
        return 0;
      }
    })
    .toBe(1);
  await expect(page.getByRole("status").filter({ hasText: /Saved in this browser.*encrypted/ })).toBeVisible();

  await page.reload();
  await expect(page.getByRole("heading", { name: "Enter passphrase" })).toBeVisible();
  await expect(page).toHaveTitle("Enter passphrase | crownguard");
  await page.evaluate(() => {
    const original = crypto.subtle.decrypt.bind(crypto.subtle);
    const w = window as unknown as { releaseDecrypt: () => void; decryptStarted: boolean };
    w.decryptStarted = false;
    const gate = new Promise<void>((resolve) => { w.releaseDecrypt = resolve; });
    crypto.subtle.decrypt = async (...args: Parameters<SubtleCrypto["decrypt"]>) => {
      w.decryptStarted = true;
      await gate;
      return original(...args);
    };
  });

  await page.getByLabel("Passphrase").fill("unlock-busy-1234");
  await page.getByRole("button", { name: "Unlock", exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { decryptStarted: boolean }).decryptStarted)).toBe(true);
  await expect(page.getByRole("button", { name: "Unlock", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Remove from this browser" })).toBeDisabled();

  await page.evaluate(() => (window as unknown as { releaseDecrypt: () => void }).releaseDecrypt());
  await expect(page.getByText("Welcome back")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Riverbend Health" })).toBeVisible();
});

test("EphemeralToggle stays in sync across screens and updates passphrase guidance immediately", async ({ page }) => {
  await page.goto("./");
  const ephemeral = page.getByLabel(/Don't keep this assessment in this browser/);
  await expect(ephemeral).not.toBeChecked();
  page.once("dialog", (d) => d.accept());
  await ephemeral.check();
  await expect(ephemeral).toBeChecked();
  await expect(page.getByText(/Protects saved files and recovery data for this session/)).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: /Not kept in this browser/ })).toBeVisible();

  await page.getByRole("button", { name: "Full crown-jewel assessment" }).click();
  await page.getByLabel("Organisation name").fill("Riverbend Health");
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Remove from this browser" }).click();
  await expect(page.getByRole("heading", { name: "What would you like to do?" })).toBeVisible();
  await expect(ephemeral).toBeChecked();

  await ephemeral.uncheck();
  await expect(ephemeral).not.toBeChecked();
  await expect(page.getByRole("status").filter({ hasText: /Saved in this browser/ })).toBeVisible();
});
