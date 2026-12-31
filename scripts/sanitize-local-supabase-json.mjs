import fs from "node:fs";

const input = fs.readFileSync(process.argv[2] ?? 0, "utf8");
let status;
try {
  status = JSON.parse(input);
} catch {
  console.error("Supabase returned non-JSON output; raw output was withheld.");
  process.exit(2);
}

const loopback = new Set(["127.0.0.1", "::1", "localhost"]);
const endpoints = {};
function collect(service, value, name = undefined) {
  if (Array.isArray(value)) {
    for (const entry of value) collect(service, entry, name);
    return;
  }
  if (!value || typeof value !== "object") return;
  if (value.address !== undefined || value.url !== undefined) {
    let address = String(value.address ?? "");
    if (!address && value.url) address = new URL(value.url).hostname;
    if (address.includes("://")) address = new URL(address).hostname;
    address = address.replace(/^\[|\]$/g, "");
    if (!loopback.has(address.toLowerCase())) {
      console.error(`Supabase reported a non-loopback listener for ${service}; status withheld.`);
      process.exit(3);
    }
    endpoints[service] ??= [];
    endpoints[service].push({ name, address, port: value.port, protocol: value.protocol });
    return;
  }
  for (const [childName, child] of Object.entries(value)) collect(service, child, childName);
}

for (const [service, value] of Object.entries(status.endpoints ?? {})) collect(service, value);
console.log(JSON.stringify({ id: status.id, runtime: status.runtime, state: status.state, endpoints }, null, 2));
