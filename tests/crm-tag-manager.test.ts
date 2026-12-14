import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CRMTagManager } from "../src/components/crm/CRMTagManager.tsx";

test("tag manager uses a compact form, live preview, palette, and organization tag rows", () => {
  const markup = renderToStaticMarkup(React.createElement(CRMTagManager, {
    tags: [{ id: "t1", organizationId: "o1", name: "Soja", color: "#00a83e", emoji: "🌱", updatedAt: "2026-11-04T10:00:00Z" }],
    canManage: true, busy: false, onCreate: async () => true, onUpdate: async () => true, onArchive: () => {},
  }));
  assert.match(markup, /Organize os marcadores dos seus negócios/);
  assert.match(markup, /Nome da tag/);
  assert.match(markup, /Emoji \(opcional\)/);
  assert.match(markup, /🌱 Soja/);
  assert.match(markup, /Prévia da tag/);
  assert.match(markup, /Criar tag/);
  assert.match(markup, /aria-label="Cor da nova tag"/);
  assert.match(markup, /aria-label="Editar tag Soja"/);
  assert.match(markup, /Soja/);
  assert.match(markup, /Arquivar tag Soja/);
  assert.doesNotMatch(markup, /A API não fornece uma contagem/);
  assert.doesNotMatch(markup, /oportunidades por tag/);
});
