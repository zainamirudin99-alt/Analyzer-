# AUDIT 05 — AI Multi-Provider Integration Audit (Gemini, OpenAI, Claude)

**Aplikasi:** ANALYZER(?) (`analyzerpdf`)  
**Tanggal Audit:** 2026-12-01  
**Lingkup:** Kompatibilitas SDK/endpoint & model ID resmi (diverifikasi terhadap dokumentasi resmi provider per Desember 2026), propagasi pilihan model `SettingsTab.tsx` → backend, failover HTTP 429 Gemini, penanganan error/timeout OpenAI & Claude, parsing respons JSON/Markdown/terpotong, dan validitas *Test Connection*.

---

## 1. Audit Model Identifier (Verifikasi Dokumentasi Resmi — Desember 2026)

Seluruh provider menggunakan `fetch()` langsung (tanpa SDK pihak ketiga di `package.json`). Berikut audit setiap model ID hardcoded terhadap status resmi provider per Desember 2026:

### A. Google Gemini (`src/lib/gemini.ts`, `api/settings/route.ts`, `api/analyze/route.ts`, `api/msma/ai-interpret/route.ts`, `SettingsTab.tsx`, `UploadTab.tsx`, `.env.example`)
| Model ID di Kode | Status Resmi (Des 2026) | Temuan |
|---|---|---|
| `gemini-3.8-flash`, `gemini-3.6-flash` | **Aktif (GA 2026)** | Valid sebagai model Flash seri 3 terbaru. |
| `gemini-3.7-flash`, `gemini-3.7-pro`, `gemini-argon`, `gemini-3.5-flash` (bukan `-lite`), `gemini-3.1-flash`, `gemini-3.0-pro` | **TIDAK TERVERIFIKASI / HALUSINASI** | `gemini-3.7-flash` dijadikan default global di 12+ lokasi (`.env.example:8`, `SettingsTab.tsx`, `UploadTab.tsx`, `api/settings/route.ts:17,154`, `schema.sql:53`), tidak konsisten dengan `gemini.ts:751` (`gemini-3.8-flash`). |
| `gemini-3.1-pro` | **Mismatch Slug** | Slug resmi preview menggunakan `-preview` (`gemini-3.1-pro-preview`). |
| `gemini-2.5-flash`, `gemini-2.5-pro` | **Deprecated / Auto-Rerouted (mulai 1 Des 2026)** | `api/msma/ai-interpret/route.ts:48` menghardcode `gemini-2.5-flash` secara tunggal dan mengabaikan pilihan user. |
| `gemini-2.0-flash`, `gemini-2.0-flash-lite`, `gemini-2.0-pro-exp` | **SHUT DOWN (1 Juni 2026)** | Masih ada di UI & antrian fallback `gemini.ts:40-42,507,510,514,516` — menghasilkan HTTP 404. |
| `gemini-1.5-flash`, `gemini-1.5-pro` | **SHUT DOWN / RETIRED** | Masih ada di UI & antrian fallback `gemini.ts:48-49,508-509,515,517` — menghasilkan HTTP 404. |

### B. OpenAI (`src/lib/openai.ts`, `SettingsTab.tsx`, `UploadTab.tsx`, `api/settings/route.ts`, `api/analyze/route.ts`)
| Model ID di Kode | Status Resmi (Des 2026) | Temuan |
|---|---|---|
| `gpt-4o`, `gpt-4o-mini` | **Valid (Aktif)** | Default `gpt-4o-mini` valid; seri `gpt-4.1` / `gpt-5` (`gpt-5-mini`) belum masuk daftar bawaan. |
| `gpt-4-turbo` | **Legacy** | Masih ada di `openai.ts:33`. |
| `o1-mini` | **Payload-Incompatible (BUG)** | `openai.ts:67-68,141-151` mengirim `max_tokens`, `temperature`, `role: 'system'`, dan `response_format` yang ditolak model reasoning `o1-*`/`o3-*`/`gpt-5*` dengan HTTP 400. |
| `GPT Luna`, `GPT Pro` | **HALUSINASI / INVALID** | Hardcoded sebagai chip kustom bawaan di `SettingsTab.tsx:194,1051,1118` (mengandung spasi, pasti gagal HTTP 400/404). |

### C. Anthropic Claude (`src/lib/claude.ts`, `SettingsTab.tsx`, `UploadTab.tsx`, `api/settings/route.ts`, `api/analyze/route.ts`)
| Model ID di Kode | Status Resmi (Des 2026) | Temuan |
|---|---|---|
| `claude-opus-5-5`, `claude-sonnet-5-5`, `claude-haiku-5-5`, `claude-haiku-4-5`, `claude-opus-4-5` | **Valid (Generasi 4.5–5.5 dateless)** | Sesuai dokumentasi resmi Anthropic `claude-{name}-{major}[-{minor}]`. |
| `claude-opus-5`, `claude-sonnet-5`, `claude-fable-5-1` | **Mismatch Slug** | ID resmi adalah `claude-opus-5-5`, `claude-sonnet-5-5`, `claude-fable-5-2`. |
| `claude-3-7-sonnet-20250219` | **DEPRECATED / RETIRED & MISLABELED** | Dijadikan default global Claude (`claude.ts:78,149,224`, `api/analyze/route.ts:131`, `api/settings/route.ts:76,117`, `SettingsTab.tsx`, `UploadTab.tsx`) dan diberi label keliru `"Claude Sonnet 4 / 3.7"`. |
| `claude-3-5-sonnet-20241022`, `claude-3-5-haiku-20241022`, `claude-3-opus-20240229` | **DEPRECATED / RETIRED** | Masih ada di katalog UI `claude.ts:70,79,87`. |

---

## 2. Audit Propagasi Pengaturan (`SettingsTab.tsx` → Backend)

1. **Key `localStorage` MSMA Salah (`MsmaFinalReportStep.tsx:103` vs `SettingsTab.tsx:657`):** MSMA membaca `localStorage.getItem('gemini_api_key')`, padahal `SettingsTab` menyimpan di `'custom_gemini_key'`. API key pribadi pengguna tidak pernah terkirim ke `/api/msma/ai-interpret`.
2. **Pemalsuan Nama Model Aktif (`settings/route.ts:175-187`, `gemini.ts:841-850`):** Kondisi `preferredModel.includes('3.') || preferredModel.includes('argon')` membuat respons tetap melaporkan `activeModel: preferredModel` / `modelUsed: chosenModel` meskipun model tersebut gagal 404 dan permintaan sebenarnya diproses oleh model fallback lain.
3. **Banner Test Connection Tertimpa (`SettingsTab.tsx:747-755`):** Setelah uji koneksi sukses, `handleSaveLocalSettings()` dipanggil tanpa `await` dan langsung menimpa `testResult`, menyembunyikan nama model aktif hasil pengujian.
4. **UI Model Manual & Effort:** Input manual OpenAI/Claude yang tidak ada di chip bawaan tidak menampilkan nilai tersimpan di `<select>` setelah reload (`SettingsTab.tsx:493-530`). `UploadTab.tsx:1246` tidak menyertakan tombol effort `'extra'` yang tersedia di `SettingsTab.tsx:1341`.

---

## 3. Audit Failover, Timeout, Error Handling & JSON Parsing

| Aspek | Temuan Kritis & Tinggi | Lokasi |
|---|---|---|
| **Silent Heuristic Fallback** | Kegagalan provider apa pun (401/403 key salah, 404 model tak ada, 429 habis kuota, 503 outage) **ditelan** lalu diisi skor hitung kata kunci (`evaluateDocumentHeuristically`) dan dikembalikan sebagai HTTP 200 `{ success: true }` serta disimpan ke database atas nama model AI. | `src/lib/gemini.ts:756-763,860-867`, `src/app/api/analyze/route.ts:174-185` |
| **HTTP 429 & Retry-After** | Tidak ada pembacaan header `Retry-After` atau backoff di ketiga provider. `gemini.ts:626` langsung beralih model, sementara `openai.ts` & `claude.ts` gagal seketika. | `gemini.ts:626`, `openai.ts:155`, `claude.ts:307` |
| **Timeout & Vercel Budget** | `openai.ts` (`L58,132`) dan `claude.ts` (`L169,284`) **tidak memiliki `AbortController` timeout**. `gemini.ts` memiliki worst-case **294 detik** (`3×8s` discovery + `5×3×18s` request) jauh di atas batas 60s. `settings/route.ts:169` menguji seluruh `testQueue` (15–30+ model) tanpa `maxDuration`. | `gemini.ts:451-641,780-827`, `openai.ts:58,132`, `claude.ts:169,284`, `settings/route.ts:169` |
| **Fail-Fast 401/403 & Bug 404 `v1`** | `gemini.ts:635` mencoba ulang HTTP `403` hingga 15× (5 model × 3 upaya). Pada HTTP `404` di `i === 0`, `continue` melompat ke `i === 1` (`v1beta` query) lalu `break` sehingga fallback `v1` (`i === 2`) **tidak pernah tereksekusi**. | `gemini.ts:626-635` |
| **Pemborosan Token Ping Claude** | `testClaudeConnection` mengirim `max_tokens` hingga `40960` dan `thinking.budget_tokens` hingga `32768` hanya untuk prompt `"Ping test"`. | `claude.ts:158-178` |
| **Kebocoran API Key di Log** | `gemini.ts:639` mencatat `attempt.url` lengkap (mengandung `?key=<API_KEY>`) ke `console.warn`. | `gemini.ts:592,599,639` |
| **Parsing JSON & Truncation** | (a) Jika `extractAndParseJSON` gagal dan mengembalikan `{}`, `normalizeScores` mengisi semua 18 indikator dengan `0` dan mengembalikan `success: true`. (b) Scanner `{`/`}` mengabaikan literal string berquote. (c) `maxOutputTokens: 2048` di `gemini.ts:821` rawan terpotong oleh *thinking tokens* dan `finishReason` tidak pernah diperiksa. (d) `msma/ai-interpret/route.ts:75` memakai `JSON.parse(rawText)` mentah (crash 500 bila ber-fence ` ```json `). | `gemini.ts:319-411,821-852`, `openai.ts:167`, `claude.ts:328`, `msma/ai-interpret/route.ts:75` |
| **PDF Scan di OpenAI/Claude** | Untuk PDF hasil scan (`<50 chars`), `base64Fallback` hanya dikirim ke Gemini; OpenAI & Claude menerima `pdfText: undefined` sehingga mengirim prompt **tanpa teks dokumen** dan menghalusinasikan skor 18 indikator. | `analyze/route.ts:117-158`, `openai.ts:115`, `claude.ts:248` |

---

## 4. Rencana Remediasi AI Provider (Fase 14)

1. Hapus silent heuristic fallback palsu di `analyzeWithGemini` & `analyze/route.ts` — kembalikan HTTP error yang jelas dan jujur saat AI gagal atau key tidak valid.
2. Bersihkan model katalog: hapus model pensiun (`gemini-1.5-*`, `gemini-2.0-*`, `claude-3-*`) dan model halusinasi (`gemini-3.7-*`, `gemini-argon`, `GPT Luna`, `GPT Pro`); perbarui default ke model aktif terverifikasi (`gemini-3.8-flash` / `gemini-2.5-flash` fallback, `gpt-4o-mini` / `gpt-4.1-mini` / `gpt-5-mini`, `claude-sonnet-5-5` / `claude-haiku-5-5`), dan hentikan pemalsuan `activeModel`/`modelUsed`.
3. Perbaiki `MsmaFinalReportStep.tsx` agar membaca `custom_gemini_key`, perbaiki `msma/ai-interpret/route.ts` agar memakai header `x-goog-api-key`, `finally { clearTimeout }`, dan `extractAndParseJSON`.
4. Tambahkan `AbortController` timeout pada OpenAI/Claude, fail-fast pada HTTP 401/403, matikan thinking pada ping test Claude (`max_tokens: 16`), batasi `testQueue` di `settings/route.ts` (maks 3 model + `maxDuration = 30`), pindahkan auth Gemini ke header `x-goog-api-key` tanpa logging key, tangani model reasoning OpenAI (`o1`/`o3`/`gpt-5`) tanpa `temperature`/`max_tokens` ilegal, dan tolak PDF scan kosong pada OpenAI/Claude dengan HTTP 422.
5. Perkeras `extractAndParseJSON` (string-aware brace matching + error eksplisit jika 0 kunci indikator ditemukan + pemeriksaan `finishReason`).
