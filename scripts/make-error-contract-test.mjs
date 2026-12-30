import assert from "node:assert/strict";
import { makeError } from "../dist/services/format.js";

const result = makeError("synthetic failure");
assert.equal(result.isError, true, "makeError must set isError: true");
assert.ok(Array.isArray(result.content) && result.content.length > 0, "makeError must return text content");
assert.equal(result.content[0].type, "text");
assert.match(result.content[0].text, /^Error: .*synthetic failure/);
assert.equal("structuredContent" in result, false, "makeError must omit structuredContent so strict outputSchema tools do not fail with MCP -32602");
assert.equal(result.structuredContent, undefined);
console.log("makeError contract test passed");
