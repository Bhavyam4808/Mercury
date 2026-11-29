import fs from "node:fs";
import path from "node:path";

const CLIENT_SRC = path.resolve("client/src");
const BANNED_PATTERNS = [
  { name: "bg-gradient", regex: /\bbg-gradient-/g },
  { name: "purple/violet/pink/neon", regex: /\b(bg|text|border)-(purple|violet|pink|fuchsia|cyan|indigo|lime)-/g },
  { name: "animate-pulse/bounce", regex: /\banimate-(pulse|bounce|ping)\b/g },
  { name: "shadow-xl/2xl", regex: /\bshadow-(lg|xl|2xl)\b/g },
];

function walk(dir) {
  let files = [];
  if (!fs.existsSync(dir)) return files;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files = files.concat(walk(full));
    else if (/\.(tsx?|css)$/.test(entry.name)) files.push(full);
  }
  return files;
}

const violations = [];
for (const file of walk(CLIENT_SRC)) {
  const content = fs.readFileSync(file, "utf8");
  for (const pat of BANNED_PATTERNS) {
    const matches = content.match(pat.regex);
    if (matches) {
      violations.push(`${path.relative(process.cwd(), file)}: ${pat.name} (${matches.join(", ")})`);
    }
  }
}

if (violations.length > 0) {
  console.error("Design token violations found:\n" + violations.join("\n"));
  process.exit(1);
}
console.log("Design token check passed: 0 violations.");
