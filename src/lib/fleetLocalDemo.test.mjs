import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const sourceRoot = path.join(projectRoot, "src");
const packageJson = JSON.parse(fs.readFileSync(path.join(projectRoot, "package.json"), "utf8"));
const demoPage = fs.readFileSync(path.join(sourceRoot, "pages/FleetManagementDemo.jsx"), "utf8");

function listSourceFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = path.join(directory, entry.name);
    return entry.isDirectory() ? listSourceFiles(fullPath) : [fullPath];
  });
}

test("the app does not import or depend on Base44", () => {
  const dependencyNames = [
    ...Object.keys(packageJson.dependencies || {}),
    ...Object.keys(packageJson.devDependencies || {}),
  ];
  assert.equal(dependencyNames.some((name) => /base44/i.test(name)), false);

  const sourceFiles = listSourceFiles(sourceRoot).filter((file) => !file.endsWith("fleetLocalDemo.test.mjs"));
  const base44References = sourceFiles.filter((file) =>
    /base44client|from\s*["'][^"']*base44|import\s*\(\s*["'][^"']*base44|\bbase44\.(entities|integrations|functions|auth)/i.test(fs.readFileSync(file, "utf8")),
  );
  assert.deepEqual(base44References, []);
});

test("the fleet demo is local state only and does not call Supabase or Base44", () => {
  assert.match(demoPage, /LOCAL DEMO/);
  assert.match(demoPage, /no Base44 or Supabase login/i);
  assert.match(demoPage, /refreshing the page resets/i);
  assert.doesNotMatch(demoPage, /base44client|supabaseclient|supabase\.|base44\.|fetch\s*\(/i);
});

test("the standalone demo bypasses authentication and uses local-only settings", () => {
  const app = fs.readFileSync(path.join(sourceRoot, "App.jsx"), "utf8");
  const entrypoint = fs.readFileSync(path.join(sourceRoot, "main.jsx"), "utf8");
  const launcher = fs.readFileSync(path.join(projectRoot, "scripts/dev-fleet-demo.mjs"), "utf8");
  const siteContent = fs.readFileSync(path.join(sourceRoot, "lib/siteContent.js"), "utf8");
  assert.match(app, /VITE_FLEET_DEMO_ONLY/);
  assert.match(launcher, /VITE_FLEET_DEMO_ONLY = "true"/);
  assert.match(launcher, /http:\/\/127\.0\.0\.1:54321/);
  assert.match(launcher, /local-demo-no-backend/);
  assert.match(entrypoint, /VITE_FLEET_DEMO_ONLY !== 'true'/);
  assert.match(siteContent, /VITE_FLEET_DEMO_ONLY === "true"[\s\S]*?return/);
});

test("the fleet signup option and landing-page button use Fleet Management wording", () => {
  const registration = fs.readFileSync(path.join(sourceRoot, "pages/Register.jsx"), "utf8");
  const landingNav = fs.readFileSync(path.join(sourceRoot, "components/landing/LandingNav.jsx"), "utf8");
  const hero = fs.readFileSync(path.join(sourceRoot, "components/landing/Hero.jsx"), "utf8");
  const app = fs.readFileSync(path.join(sourceRoot, "App.jsx"), "utf8");
  assert.match(registration, />Fleet Management</);
  assert.match(registration, /Local preview only\. Account creation is disabled/);
  assert.match(landingNav, /to="\/register\?role=fleet_owner"[\s\S]*?Manage Fleet/);
  assert.match(hero, /to="\/register\?role=fleet_owner"[\s\S]*?Manage Fleet/);
  assert.match(app, /<Route path="\/register" element={<Register \/>} \/>/);
});
