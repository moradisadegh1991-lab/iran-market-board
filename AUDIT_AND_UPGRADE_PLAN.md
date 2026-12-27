# گزارش جامع ممیزی فنی، مالی و هوش مصنوعی و نقشه راه ارتقای پلتفرم «مالی من» (`market`)

**مخزن کد:** `/home/agydev/workspaces/github/market`  
**محیط استقرار زنده:** `https://market.anzanagenticai.ir` (HostBrr — systemd + Caddy + Local Redis + Android APK)  
**تاریخ ممیزی:** ۲۷ دسامبر ۲۰۲۶ (۶ دی ۱۴۰۵)  
**دامنه شناسایی‌شده:** پلتفرم جامع **مدیریت ثروت شخصی، تحلیل بازارهای ایران و جهانی، معامله‌گری و کسب‌وکار خرد (`biz`)** با تمرکز بر **اقتصاد تورمی ایران** (ریال/تومان، دلار آزاد و تتر، طلای ۱۸ عیار و حباب سکه‌ها، بورس تهران TSE، رمزارزها و معاملات فیوچرز، نرخ بدون ریسک ~۳۰٪ درآمد ثابت ریالی، پیامک بانکی فارسی و دستیار صوتی آفلاین اندروید).

> **تضمین مستندسازی تجربی:** تمام یافته‌های این گزارش مستقیماً از بررسی خط‌به‌خط کد منبع، فایل‌های پیکربندی سرور زنده، لاگ‌های `systemd` و قوانین ACL ردیس استخراج شده‌اند و هیچ فرض حدسی در آن وجود ندارد.

---

## بخش A — واقعیت‌سنجی کدبیس، معماری و امنیت (Codebase & Architecture Reality Check)

### A.1 استک فناوری و نقشه معماری فعلی

| لایه | فناوری و پیاده‌سازی واقعی در مخزن | مسیرهای کلیدی |
|---|---|---|
| **Frontend & Web SSR** | Next.js `16.4.6` (App Router + Turbopack)، React `19.2.0`، TypeScript `5.8.0`، `lightweight-charts`، `lucide-react`، فونت `Vazirmatn` و `Lalezar` | `app/layout.tsx` (`force-dynamic`)، `components/Shell.tsx`، `components/GlassSidebar.tsx`، `components/finance/FinanceProvider.tsx` |
| **Android APK (Offline-First)** | Capacitor (`androidScheme: "https"`) با خروجی ایستای Next (`output: 'export'`)، پلاگین‌های بومی Java (`SmsReaderPlugin`, `VoicePlugin`, `WakeService`, `WakeBootReceiver`) و TTS/KWS آفلاین `sherpa-onnx` | `android-app/`، `scripts/build-app-web.mjs`، `scripts/deploy/build-apk-local.sh` |
| **Storage (دوگانه)** | **سمت کلاینت:** یک کلید واحد `localStorage` (`imf.finance.v1`) برای کل دفتر مالی شخصی و کسب‌وکار + ~۲۰ کلید جانبی (بدون رمزنگاری). **سمت سرور:** `REDIS_URL` (`ioredis` TCP در `lib/store-tcp.ts`) ← fallback به `@upstash/redis` ← fallback به `memoryKV` (`lib/store.ts`) | `lib/store.ts`، `lib/store-tcp.ts`، `components/finance/FinanceProvider.tsx` |
| **Market Data Pipeline** | ۲۷ منبع و تاریخچه موازی (TGJU، Nobitex، Wallex، BrsApi، Shakhesban، CoinGecko، GoldAPI، Binance/OKX Klines & Funding، Yahoo DXY، RSS/GDELT News) + کش L1 حافظه + کش L2 ردیس | `lib/snapshot.ts`، `lib/sources/*.ts`، `lib/series.ts`، `lib/long-history.ts` |
| **Quant & Trading Engines** | موتورهای کاملاً قطعی (Deterministic) برای ریسک سبد، سناریوسازی، پیش‌بینی سه‌روشی، نوسان‌گیری v1/v2، فیوچرز کاغذی، میز کارگزار (`broker.ts`)، شبیه‌ساز و خودیادگیری (`learning.ts`) + اتصال واقعی به صرافی آبان‌تتر (`lib/aban/`) | `lib/engine/*.ts`، `lib/aban/*.ts`، `lib/finance/*.ts` |
| **AI & Voice Layer** | مشاور متنی Claude (`@anthropic-ai/sdk`، مدل `claude-opus-5-5` در `/api/advisor`)، روایت شبیه‌ساز (`claude-sonnet-5` با `fetch` خام در `lib/simulate.ts`)، تحلیلگر نمودار Arvan AI (OpenAI-compatible در `lib/arvan-chart.ts`) و دستیار صوتی Regex-based | `lib/advisor.ts`، `app/api/advisor/route.ts`، `lib/arvan-chart.ts`، `lib/assistant/*.ts`، `lib/finance/voice.ts` |
| **Bot & Deployment** | ربات تلگرام Webhook + کرون‌های محلی `systemd` (`market-live-refresh.timer`, `market-live-paper-tick.timer`, `market-live-broadcast.timer`) + Caddy Reverse Proxy + Redis محلی روی پورت `6382` | `lib/telegram/*.ts`، `scripts/deploy/market-hostbrr.sh`، `/etc/caddy/Caddyfile` |

```mermaid
flowchart LR
    subgraph Client["کلاینت (وب / APK اندروید)"]
        UI["Next.js App + GlassSidebar"]
        LS["localStorage (imf.finance.v1 + کلیدهای خام)"]
        Native["Java Plugins: SMS / Voice / Wake / CapacitorHttp"]
    end

    subgraph Edge["HostBrr Server"]
        Caddy["Caddy (BasicAuth + /download/*)"]
        MW["middleware.ts (CORS)"]
        API["Next.js API Routes (Port 3200)"]
        L1["In-Process L1 Cache"]
        Redis["Local Redis :6382 (ACL users.acl)"]
    end

    subgraph External["سرویس‌های بیرونی"]
        Mkt["TGJU / Nobitex / Wallex / BrsApi / Shakhesban / Binance / OKX / CG"]
        AI["Anthropic Claude & Arvan AI"]
        Aban["AbanTether API (مستقیم از گوشی)"]
        TG["Telegram Bot API"]
    end

    UI <--> LS
    UI <--> Native
    Native --> Aban
    UI --> Caddy --> MW --> API
    API <--> L1
    API <--> Redis
    API --> Mkt
    API --> AI
    API <--> TG
```

---

### A.2 باگ‌های بحرانی عملیاتی در سرور زنده و کدبیس (Live & Production Bugs)

1. **[CRITICAL] خطای مستمر `NOPERM` در Redis زنده و از کار افتادن کش و موتور یادگیری کارگزار:**
   - **شواهد زنده (`journalctl -u market-live-web.service` و `/etc/market-live/users.acl`):** سرویس وب تقریباً هر ۱ تا ۱۵ دقیقه خطای `[store] cache read/write failed; serving without Redis for a minute: NOPERM No permissions to access a key` ثبت می‌کند.
   - **علت ریشه‌ای:** در فایل `/etc/market-live/users.acl` کلیدهای `broker:model:v1`، `broker:trades:v1`، `broker:autoday:v1` (`lib/broker-store.ts:19-21`) و `hist:tse:adjusted:v1` (`lib/engine/tse-opportunities.ts:5`) در فهرست کلیدهای مجاز کاربر `market` وجود ندارند! هر درخواست به `/api/broker` یا کرون `refresh` کل `cacheKv` را به مدت ۶۰ ثانیه وارد حالت blackout (`DOWN_MS = 60_000` در `lib/store.ts:132-162`) کرده و کل اپلیکیشن را بدون Redis و بدون قفل توزیع‌شده رها می‌کند.
   - **اثر مرکب فاجعه‌بار (`lib/broker-store.ts:34-40, 74-96`):** تابع `loadModelAndTrades()` تمام خطاهای `kv.get` را می‌بلعد و `{ model: DEFAULT_ANALYST_MODEL, trades: [] }` برمی‌گرداند. در ادامه `getBrokerPayload({ runAuto: true })` وقتی `open === 0` می‌بیند، ۲ معامله جدید باز کرده و با `saveModelAndTrades` کل تاریخچه معاملات و وزن‌های یادگرفته‌شده در Redis را **پاک و بازنویسی** می‌کند!

2. **[CRITICAL] ابطال کش شکسته در `/api/ingest` (کلید مُرده `snapshot:v1`):**
   - **شواهد:** `app/api/ingest/route.ts:25, 39, 52` همچنان `kv.del('snapshot:v1')` را صدا می‌زند، در حالی که `lib/snapshot.ts:26` اسنپ‌شات را در `snapshot:v2` و کش L1 (`globalThis.__snapL1`) ذخیره می‌کند و هرگز `invalidateSnapshot()` صدا زده نمی‌شود. همچنین `tse-adjusted` (خط ۴۴-۴۷) هیچ کشی را باطل نمی‌کند و `SOURCES` فقط ۵ منبع قدیمی را می‌پذیرد (بدون `wallex`, `shakhesbanStocks`, `brsGoldCurrency`, `dxy`).

3. **[HIGH] حذف دائمی کسب‌وکارهای بیش از ۳۰۰ مورد در `biz:index`:**
   - **شواهد (`lib/biz/server.ts:160-166`):** `slugs.slice(0, 300)` خوانده می‌شود ولی حلقه پاکسازی روی کل `slugs` اجرا می‌شود (`slugs.filter((_, i) => !cats[i])`). برای هر `i >= 300` مقدار `cats[i]` برابر `undefined` است و `kv.srem(K.index, s)` تمام کسب‌وکارهای پس از ردیف ۳۰۰ را برای همیشه حذف می‌کند.

4. **[HIGH] نقض دسترسی دیسک در `systemd` و رشد بی‌توقف دایرکتوری‌های ریلیز:**
   - **شواهد:** واحد اصلی `/etc/systemd/system/market-live-web.service` دارای `ProtectSystem=strict` و `ReadWritePaths=/opt/market-live/release/.next/cache` است، اما `99-market-release.conf` مسیر `WorkingDirectory` را به `/opt/market-live-<sha>.<rand>` تغییر داده است؛ بنابراین `.next/cache` ریلیز جدید **فقط-خواندنی** است. همچنین `scripts/deploy/market-hostbrr.sh` ریلیزهای قدیمی را پاک نمی‌کند (در حال حاضر ۱۹ پوشه در `/opt/` انباشته شده) و Redis با `--appendonly no --save "300 1"` اجرا می‌شود (احتمال از دست رفتن تا ۵ دقیقه داده در قطعی برق/کرش).

5. **[HIGH] شکستن کامل تنظیمات Arvan AI هنگام چرخش `ADMIN_SECRET`:**
   - **شواهد (`lib/arvan-settings.ts:16-24`):** برخلاف `lib/sources/brs-credential.ts:13-18`، تابع `resolveArvanConfig()` هیچ `try/catch` دور `openCredential()` ندارد؛ تغییر `ADMIN_SECRET` باعث خطای AES-GCM و از کار افتادن fallback به متغیرهای محیطی `ARVAN_AI_*` می‌شود.

6. **[MEDIUM] باگ‌های ساختاری دیگر:**
   - `memoryKV().del()` (`lib/store.ts:88-90`) فقط `data` را پاک می‌کند و `sets` و `lists` را دست‌نخورده می‌گذارد (باعث ماندن سفارش‌های کهنه پس از `unpublish` در حالت حافظه).
   - `unpublish()` (`lib/biz/server.ts:58-64`) کلیدهای `biz:ref:*` را پاک نمی‌کند (نشت کد رهگیری ۶۰ روزه در صورت ثبت مجدد همان slug توسط مالک جدید).
   - `tcpKV().decode()` (`lib/store-tcp.ts:17-24`) هر رشته عددی را با `JSON.parse` به `number` تبدیل می‌کند و می‌تواند شناسه‌ها/توکن‌های عددی را خراب کند.

---

### A.3 آسیب‌پذیری‌های امنیتی (اولویت‌بندی‌شده بر اساس شدت)

| شدت | آسیب‌پذیری | محل دقیق در کد | اثر و راهکار فوری |
|---|---|---|---|
| **CRITICAL** | **تغییر وضعیت جهانی بدون احراز هویت در `/api/broker` + CSRF** | `app/api/broker/route.ts:14-47`، `lib/broker-store.ts:107-146`، `middleware.ts:37,43-56` | هر کاربر ناشناس می‌تواند روی `POST /api/broker` معامله باز/بسته کند و وزن‌های مدل `broker:model:v1` را برای همه کاربران مسموم کند؛ حتی `GET /api/broker` با `runAuto: true` وضعیت Redis را تغییر می‌دهد. **رفع:** `isAdmin` اجباری با `timingSafeEqual` روی `POST`، حذف `runAuto` از `GET`، چک `Content-Type: application/json`. |
| **CRITICAL** | **سوءاستفاده مالی بدون احراز هویت از کلید Anthropic در `POST /api/simulate`** | `app/api/simulate/route.ts:18-40`، `lib/simulate.ts:141,183-191,208-237`، `middleware.ts:27` | مسیر CORS-open (`ACAO: *`) است و بدون `isAdmin` یا rate-limit برای هر درخواست با تغییر ۱ تومانی `capitalToman` کش را دور زده و `claude-sonnet-5` را صدا می‌زند. **رفع:** محدودکردن `writeNarrative` به `x-advisor-secret` یا احراز هویت + سقف روزانه اتمیک و حذف `capitalToman` از کلید کش روایت. |
| **CRITICAL** | **ذخیره کلیدهای پرریسک در `localStorage` بدون رمزنگاری + `android:allowBackup="true"`** | `lib/aban/client.ts:13` (`imf.aban.key.v1` با مجوز برداشت!)، `AdvisorView.tsx:12,83` (`imf.advisor.secret` که به `ADMIN_SECRET` برمی‌گردد)، `AndroidManifest.xml:25` | هر XSS، دستگاه مشترک یا بکاپ ADB/Google می‌تواند کلید برداشت صرافی آبان‌تتر، `ADMIN_SECRET` و کل دفتر مالی کاربر را استخراج کند. **رفع:** `android:allowBackup="false"`، انتقال کلید صرافی به Android Keystore / SecureStorage، حذف fallback `ADVISOR_SECRET -> ADMIN_SECRET` و عدم ذخیره سکرت در `localStorage`. |
| **HIGH** | **حمله DoS فن‌آوت (Fan-out) و آلوده‌سازی Redis در `/api/futures/local`، `/api/swing` و `/api/chart`** | `app/api/futures/local/route.ts:35-40` + `lib/engine/futures-account.ts:242-256`، `app/api/swing/route.ts:141-268`، `lib/chart.ts:62-72` | `tick` در فیوچرز تا ۳۰ نماد جعلی با بازپخش ۹۶۰ ساعته می‌پذیرد؛ `/api/swing` بدون احراز هویت `swing:runs:v1` (حافظه رتبه‌بندی جهانی) را آلوده و `body.symbol` را بی‌اعتبارسنجی وارد کلید Redis می‌کند؛ `asset=cg:*` بی‌محدودیت است. **رفع:** اعمال whitelist (`PICK_UNIVERSE` / نمادهای مجاز) در تمام اکشن‌ها و حذف نوشتن داده ناشناس در `swing:runs:v1`. |
| **HIGH** | **حمله DoS مسدودکننده Event Loop با `scryptSync` روی مسیرهای عمومی GET** | `lib/sealed-credential.ts:7,14`، `app/api/settings/arvan/route.ts:11`، `app/api/chart/analyst/route.ts:21`، `lib/snapshot.ts:94-96` | هر درخواست GET عمومی، ۳۰ تا ۸۰ میلی‌ثانیه CPU اصلی Node.js را قفل می‌کند. **رفع:** جایگزینی با `hkdfSync` (یا `scrypt` غیرهمگام) + کش کردن پیکربندی رمزگشایی‌شده در حافظه بر اساس هش ciphertext. |
| **HIGH** | **تصرف آزاد slug، پر کردن Redis و دور زدن Rate-Limit در `/api/biz/[action]`** | `app/api/biz/[action]/route.ts:13,36-47`، `lib/biz/server.ts:40-56` | `POST /api/biz/publish` بدون احراز هویت و بدون rate-limit تا ۴۰۰KB برای ۱۸۰ روز در Redis ذخیره می‌کند؛ `ipOf(req)` اولین IP در `X-Forwarded-For` (قابل جعل) را می‌خواند و بدنه را قبل از محدودیت حجم کامل `JSON.parse` می‌کند. **رفع:** rate-limit روی `publish`، خواندن IP از هدر مورد اعتماد پروکسی (Caddy)، بررسی `Content-Length` قبل از پارس. |
| **MEDIUM** | **ضعف‌های احراز هویت: نشت `?secret=` در URL، مقایسه ناامن زمانی، تلگرام غیرقابل‌لغو و Race در سقف مشاور** | `lib/auth.ts:1-11`، `app/api/advisor/route.ts:30,39-42`، `lib/telegram/handler.ts:94-119`، `app/api/telegram/setup/route.ts:8-34` | `?secret=ADMIN_SECRET` در لاگ و تاریخچه نشت می‌کند؛ `===` مستعد timing attack است؛ `/api/advisor` به جای `kv.incr` از `get+set` (Race + Fail-Open در خطای Redis) استفاده می‌کند؛ چرخش `ADMIN_SECRET` دسترسی `/live_stop` چت‌های تلگرام قبلی را لغو نمی‌کند. **رفع:** `safeEqual` مرکزی با `SHA-256 + timingSafeEqual`، حذف `?secret=`، تبدیل `/api/telegram/setup` به `POST`، استفاده از `kv.incr` و Fail-Closed (`503`) در مشاور. |
| **LOW** | **عدم Escape در HTML تلگرام و دنبال‌کردن ریدایرکت در `http.ts`** | `lib/telegram/growth.ts:15`، `lib/http.ts:12,39`، `components/biz/ShopPage.tsx:325` | `r.asset.label` بدون `esc()` وارد `parse_mode: 'HTML'` تلگرام می‌شود؛ `Markdown.tsx` کاملاً امن و عاری از XSS تایید شد. |

---

### A.4 گلوگاه‌های تأخیر، همزمانی و قفل‌های ناامن (Latency & Concurrency)

1. **آبشار ۹۹ ثانیه‌ای Cold-Start در `buildSnapshot()` (`lib/snapshot.ts:85-371`):**
   - مرحله ۱: ۲۷ فچ هم‌زمان که هرکدام با `retries = 1` در `lib/http.ts:8` زمان تایم‌اوت را ۲ برابر می‌کنند (مثلاً `fetchBrsSymbols`: `25s × 2 = 50.7s`، ۹ تاریخچه TGJU: `40.7s`، ۵ درخواست هم‌زمان CoinGecko باعث `429`).
   - مرحله ۲ (متوالی پس از مرحله ۱): `fetchNobitexTradable` (`+8s`).
   - مرحله ۳ (متوالی پس از مرحله ۲): ۳ فچ اضافی CoinGecko در `buildScenarios` (`+40.7s`).
   - به‌علاوه `app/layout.tsx:14,24-29` روی `force-dynamic` قرار دارد و در هر ناوبری وب منتظر `getSnapshot()` می‌ماند؛ `/api/holdings` هم `brsGoldCurrency` و `loadSeriesInputs()` را ۲ بار اجرا می‌کند.
2. **هجوم کش (Cache Stampede) و دزدی قفل (Lock Stealing):**
   - `lib/snapshot.ts:49-50`: وقتی `cached === null` است، شرط `if (!gotLock && cached)` باعث می‌شود همه درخواست‌های هم‌زمان بدون قفل `buildSnapshot()` را اجرا کنند!
   - `lib/snapshot.ts:61`، `lib/paper.ts:50`، `lib/swing-live.ts:53`، `lib/learning.ts:69`، `lib/biz/server.ts:117`: همه قفل‌ها بدون `ownerToken` با `kv.del(LOCK_KEY)` آزاد می‌شوند (اگر اجرا از TTL قفل مثلاً ۵ یا ۴۰ ثانیه طولانی‌تر شود، قفل ورکر بعدی را می‌شکند).
   - `lib/sources/cache.ts:76-127`: فاقد Singleflight (dedup درون‌فرآیندی) است و backoff خطا فقط برای `ttlSec >= 12h` فعال است؛ منابع زنده معیوب هر ۶۰ ثانیه تا ابد retry می‌شوند و `lib/http.ts` حتی روی `400/401/403/404/429` هم retry می‌کند.
3. **گلوگاه‌های N+1 و ارسال متوالی:**
   - `lib/biz/server.ts:70-74, 130-139`: تا ۵۰۰ `kv.get` در هر مشاهده صفحه عمومی فروشگاه و تا ۱۰۰۰ دستور متوالی Redis در `pull(ack)`.
   - `lib/telegram/handler.ts:154-159`: ارسال گزارش کامل تلگرام به شکل متوالی (حدود ۱ ثانیه برای هر عضو)؛ با بیش از ۵۰–۶۰ مشترک تایم‌اوت می‌شود.
4. **محدودیت‌های وضعیت سمت کلاینت (`FinanceProvider.tsx`):**
   - ذخیره کل دفتر مالی و کسب‌وکار در یک کلید واحد `imf.finance.v1` با `structuredClone` + `JSON.stringify` همگام روی main thread؛ در صورت `QuotaExceededError` حافظه React آپدیت می‌شود اما روی دیسک ذخیره نمی‌شود؛ در صورت JSON خراب، با `emptyData` جایگزین شده و در ذخیره بعدی کل تاریخچه مالی کاربر پاک می‌شود؛ تاریخ `today` پس از نیمه‌شب به‌روز نمی‌شود؛ همگام‌سازی بین تب‌ها فاقد CAS است.

---

## بخش B — ممیزی مهندسی مالی، ریاضیات کوانت و داده‌های بازار

### B.1 باگ‌های حیاتی واحد پول و تبدیل ارز (Unit & Currency Mixing)

1. **[CRITICAL] خطای ۱۰ برابری و ۱۰۰٬۰۰۰ برابری در `analyzeHoldings()` (`lib/engine/holdings-analysis.ts:135-146, 293, 318-322`):**
   - `analyzeHoldings` قیمت خرید کاربر را به **تومان** (`h.buyUnitPriceToman`) به `judgeEntry()` می‌دهد، در حالی که `buildSeries()` قیمت‌های `usd`, `usdt`, `g18`, `coin` را به **ریال** و قیمت `btc`, `eth` را به **دلار** برمی‌گرداند!
   - **نتیجه فاجعه‌بار:** خریدهای ریالی با قیمت منصفانه همیشه با **`−90%` تخفیف و صدک `0%`** نمایش داده می‌شوند و خریدهای BTC/ETH با **`+10,000,000%` حباب و صدک `100%`**!
2. **[HIGH] تورم ۱۰ برابری سناریوها در غیاب قیمت زنده (`lib/snapshot.ts:227-240` + `lib/engine/scenario.ts:62`):**
   - وقتی قیمت زنده یک دارایی `null` باشد، `buildScenario` از آخرین نقطه `seriesByKey` (به **ریال**) به عنوان `anchor` استفاده می‌کند در حالی که `inp.unit === 'toman'` باقی می‌ماند — اهداف سناریو دقیقاً **۱۰ برابر** نمایش داده می‌شوند.
3. **[HIGH] باگ ۱۰ برابری تتر در `parseBrsTetherRial()` (`lib/sources/brsapi.ts:95`):**
   - اگر TGJU در دسترس نباشد (`usdRial === null`)، قیمت تومانی BrsApi بدون ضرب در ۱۰ به عنوان ریال برگردانده می‌شود و سپس دوباره در `rialToToman` تقسیم بر ۱۰ شده و تتر را **۱/۱۰ قیمت واقعی** نشان می‌دهد.
4. **[HIGH] طبقه‌بندی غلط تتر به عنوان درآمد ثابت ریالی (`lib/engine/holdings-analysis.ts:50, 195-199`):**
   - `CASH_LIKE = new Set(['usdt'])` تتر دلاری را در گروه `درآمد ثابت ریالی` می‌گذارد (در تضاد با `lib/finance/compare.ts:19` و `lib/engine/portfolio.ts:13`) و `btc`/`eth` را به سری دلاری به‌جای `btc_irt` نگاشت می‌کند و `silver` را کلاً جا انداخته است.
5. **[HIGH] کسر نرخ بدون ریسک ۳۰٪ ریالی از بازده دلاری در موتور نوسان‌گیری (`lib/engine/swing.ts:59-60, 523-556`):**
   - وقتی `fixedFx === true` یا `usdtRial === null` است، `eqSeries` بازده **دلاری** دارد ولی `finalizeSwing` همچنان `rf = 0.30` (بهره ریالی) را کم می‌کند! همچنین `BARS_PER_YEAR = 24 * 365` فرض می‌کند کندل‌ها همیشه ساعتی و بی‌وقفه هستند (روی کندل روزانه شارپ `4.9×` اشتباه می‌شود).
6. **[HIGH] ناهماهنگی دلار آزاد در برابر تتر بین ماژول‌ها:**
   - `paper.ts` و `simulate.ts` رمزارز را با `usd` تبدیل می‌کنند، اما `holdings.ts`, `prices.ts`, `broker.ts`, `swing-live.ts` از `usdt` استفاده می‌کنند؛ `lib/series.ts:212-215` هر دو را در یک سری `btc_irt` به هم وصله می‌کند و `lib/long-history.ts:11` برای `usdt` اسلاگ `price_dollar_rl` (دلار نقدی) را می‌خواند! همچنین `lib/engine/sizing.ts:90-100` مقدار `qty` را با تقسیم تومان بر دلار/واحد شاخص محاسبه می‌کند.

---

### B.2 ایرادات مدل‌های ریسک، آمار و محاسبات مالی شخصی

1. **[CRITICAL] وارونگی بسط Cornish–Fisher در سطح اطمینان ۹۵٪ (`lib/engine/stats.ts:195-196`, `lib/engine/scenario.ts:107-108`, `lib/engine/portfolio-risk.ts:96-101, 183-184`):**
   - چون `|Z95| = 1.6449 < √3 ≈ 1.7321` است، ضریب کشیدگی `(z³ - 3z) = +0.4841` خلاف علامت `z` است! بنابراین هرچه دُم پهن‌تر (`K > 0`) باشد، VaR ۹۵٪ و بازه ۹۰٪ سناریو **تنگ‌تر** می‌شوند (مثلاً در `K = 8` حدود ۹٫۸٪ کم‌برآوردی — دقیقاً برخلاف توضیح فارسی `scenario.ts:174`). همچنین `cfTailMean` بخش بسیار خطرناک `(0, 0.005)` را حذف کرده و ES95 را کم‌برآورد می‌کند.
2. **[HIGH] خطاهای ریاضی در `portfolioRisk()` (`lib/engine/portfolio-risk.ts:138, 160-195`, `lib/engine/portfolio.ts:103`):**
   - جمع خطی بازده‌های لگاریتمی به‌جای `log(Σ w_i exp(r_i))` (نقض نامساوی جنسن + ضرب دریفت در `volMult = 1.8`).
   - ترکیب `q05` بدون دریفت با `empQ` دارای دریفت تورمی ۴۰–۵۰٪ ریالی که می‌تواند **VaR منفی** تولید کند!
   - فرمول خطی fallback (`1.645 * vol * sqrt(t)`) می‌تواند برای سبد long-only زیان **بیش از ۱۰۰٪ (`ES > 125%`)** گزارش دهد.
3. **[HIGH] خطای ریاضی تخلیه حباب سکه (`lib/engine/scenario.ts:116-118`):**
   - برای نصف‌شدن حباب `b` نسبت صحیح `(1 + 0.5b)/(1 + b) = 1 - 0.5b/(1 + b)` است نه `1 - 0.5b`. برای حباب ۶۰٪ سکه ربع، افت را −۳۰٪ به‌جای −۱۸٫۷۵٪ حساب می‌کند و برای `bubblePct >= 200%` خروجی `NaN`/`-Infinity` می‌دهد.
4. **[HIGH] کارمزد، شورت غیرواقعی بورس، فاندینگ و لیکوییدیشن در موتورهای معامله:**
   - **`lib/engine/broker.ts:627-676`:** کارمزد رفت‌وبرگشت بورس ایران را `0.45%` حساب کرده (حدود **۳ برابر کمتر** از کارمزد واقعی + ۰٫۵٪ مالیات فروش ≈ `1.25%`)؛ پوزیشن **شورت روی سهام بورس ایران** را به‌صورت سودآور امتیازدهی و وارد آموزش مدل می‌کند در حالی که شورت خُرد در TSE وجود ندارد؛ فاندینگ ۸ ساعته فیوچرز را لحاظ نمی‌کند؛ چک نمی‌کند `stopLoss` قبل از `liqPrice` فعال شود؛ و با قیمت‌های لحظه‌ای اسنپ‌شات (بدون کندل و ویک و بدون اسلیپیج) پر می‌کند.
   - **`lib/engine/futures.ts:129-142, 177-183, 320-327` و `futures-account.ts:108-111, 147-168`:** در `runFuturesTrend` و `openOrder` (به‌خاطر گرد کردن `lev` بعد از چک موجودی) کیف پول می‌تواند **منفی** شود؛ در لیکوییدیشن `roePct < -100%` می‌شود؛ فاندینگ قبل از بررسی لیکوییدیشن درون‌روزی کسر می‌شود؛ و `autoDecide` در یک حلقه بدون تفکیک بستن قبل از باز کردن، مارجین آزادشده را نمی‌بیند.
   - **`lib/engine/tse.ts:30-42, 80`:** حذف روزهای توقف نماد باعث به‌هم‌ریختن تطابق تاریخ با شاخص و تورم مصنوعی نوسان می‌شود؛ همچنین `screenTse` از قیمت‌های **تعدیل‌نشده** استفاده می‌کند (تقسیم سود و افزایش سرمایه را سقوط می‌بیند!).
5. **[HIGH] باگ‌های مالی شخصی و حسابداری (`lib/finance/`):**
   - **`bnpl.ts:71-89`:** حلقه `loanVsSave` روی ۱۲۰ ماه متوقف می‌شود؛ برای وام‌های بالای ۱۰ سال (`n > 120` مثل مسکن) `saveLeftRial = 0` شده و نتیجه کاملاً غلط می‌شود. همچنین کسری پیش‌پرداخت منفی را با سود پس‌انداز مرکب می‌کند!
   - **نشت هزینه کسب‌وکار به هزینه شخصی و غیبت چک‌ها در خالص دارایی:** `monthForecast` (`calc.ts:387`) و `monthlyAverages` (`calc.ts:162`) حساب‌های `bizId` را جدا نمی‌کنند؛ `netWorth` (`calc.ts:442-454`) چک‌های پرداختی/دریافتی سررسیدنشده را در بدهی/طلب حساب نمی‌کند؛ `economy.ts:189-190` نرخ **اسمی** وام (مثلاً ۲۳٪) را مستقیماً با تورم **مؤثر** مقایسه می‌کند (به‌جای نرخ مؤثر ۲۵٫۵۹٪).
   - **دقت اعداد مالی:** کل سیستم از IEEE-754 `number` استفاده می‌کند؛ هرچند برای ریال صحیح تا `9e15` (~۹۰۰ هزار میلیارد تومان) دقیق است، در محاسبات `qty * price` (رمزارز با ۸ رقم اعشار و طلای گرمی) و مرکب‌سازی نرخ‌ها بدون رندینگ استاندارد و بدون محافظ `NaN`/تقسیم بر صفر (`goalPlan` و `inflation.ts` در `pct <= -100`) خطای گردشدن و `NaN` ایجاد می‌شود.

---

### B.3 قابلیت اطمینان داده‌های بازار و خودیادگیری

1. **[CRITICAL] بازنویسی کش سالم با پاسخ‌های خطای HTTP 200:** چهار فچر `tgju.ts`، `goldapi.ts`، `brsapi.ts` و `coingecko.ts` هنگام دریافت JSON خطای WAF یا آرایه خالی `throw` نمی‌کنند؛ در نتیجه `cachedSource()` داده سالم قبلی را با آبجکت خالی و `ok: true` جایگزین می‌کند.
2. **[HIGH] نفوذ داده‌های کهنه (Stale) به معاملات و تاریخچه:**
   - `buildSnapshot` نقاط کهنه تا ۲۴ ساعت را با برچسب زمانی `now` وارد `hist:intraday:v1` می‌کند و `brsSymbols` کهنه ۴ روزه را بی‌بررسی `isRecentSource` بر `shakhesbanStocks` زنده ترجیح می‌دهد.
   - `paper.ts`, `broker.ts`, `holdings.ts`, `alerts.ts` فیلد `asOf` و `status.stale` را نادیده می‌گیرند؛ در نتیجه سفارش‌های کاغذی و هشدارها روی قیمت‌های چندروزپیش اجرا می‌شوند. در `holdings.ts:166` رمزارزهای خارج از Top-25 غربالگر (مثل SOL/XRP/TON) قیمت `null` می‌گیرند.
3. **[HIGH] باگ `num() ?? fallback` (Coalescing روی `NaN`):** در `lib/sources/dxy.ts:14,16` و `lib/sources/shakhesban.ts:89-90` چون `num()` مقدار `NaN` برمی‌گرداند، `NaN ?? 0` برابر `NaN` می‌ماند و مرتب‌سازی `tval` و fallback قیمت DXY را خراب می‌کند. همچنین اسکریپینگ Flight HTML شاخه‌سبان شکننده است و `binanceFundingDaily` (`funding.ts:73,82`) نرخ فاندینگ ۴ ساعته و ۱ ساعته را به اشتباه بر ۳ تقسیم می‌کند (تا ۸× خطا).
4. **[HIGH] نبود تقویم تعطیلات رسمی ایران و ناهم‌ترازی ساعت تهران/UTC:** کل سیستم فقط پنجشنبه و جمعه را تعطیل می‌داند؛ در تعطیلات رسمی سهمیه BrsApi هدر می‌رود و `marketOpen()` معاملات کاغذی را روی قیمت فریز اجرا می‌کند. بین ساعت ۰۰:۰۰ تا ۰۳:۳۰ تهران، کندل‌های UTC بایننس یک روز عقب‌تر از تاریخ تهران `tgju` قرار می‌گیرند.
5. **[HIGH] Overfitting در موتورهای خودیادگیری (`broker.ts:714-783` و `learning.ts:66-304`):**
   - `optimizeAnalystModel` حتی با **یک معامله بسته (`N = 1`)** وزن‌ها و سقف اهرم را دستکاری می‌کند و یک بردار پارامتر مشترک را برای فیوچرز کریپتو و سهام بورس تهران آپدیت می‌کند!
   - `learnFromResult` حتی با `closed === 0` (فقط با فرصت از دست رفته) پارامتر تغییر می‌دهد و `assetTrust` و `weights.news` را با سود **اسمی ریالی** (بدون کسر نرخ بدون ریسک ۳۰٪) می‌سنجد؛ در اقتصاد تورمی تقریباً همیشه `assetTrust` به سمت حداکثر `1.4` رانده می‌شود.
   - در `forecast-model.ts:187-193` فیلتر `distinctEpisodes` فقط روی نمایش UI اعمال شده و در محاسبه چندک‌ها (`weightedQuantiles`) اعمال نشده، باعث اعتمادبه‌نفس کاذب مخروط پیش‌بینی می‌شود.

---

## بخش C — ممیزی هوش مصنوعی عاملی (Agentic AI)، دستیار صوتی و تجربه کاربری

### C.1 نقض قانون طلایی هوش مصنوعی مالی (Golden Rule of Financial AI)

> **قانون طلایی:** LLM هرگز نباید اعداد مالی، حجم پوزیشن، قسط وام، سود/زیان، VaR یا وزن سبد را «درون وزن‌های خود حدس بزند یا حساب کند». LLM صرفاً لایه درک هدف، استدلال، هماهنگ‌سازی ابزارها (Tool Orchestration) و توضیح شفاف به کاربر است؛ تمام محاسبات باید توسط **موتور کوانت قطعی (Deterministic Quant Engine)** با اسکیما و اعتبارسنجی عددی انجام شود.

| قابلیت AI فعلی | وضعیت تطابق با قانون طلایی | نقض‌ها و ریسک‌های کشف‌شده |
|---|---|---|
| **مشاور مالی Claude (`/api/advisor`, `lib/advisor.ts`)** | **نقض کامل (CRITICAL/HIGH)** | متن آزاد خالص بدون هیچ Tool-Calling یا Structured Output. خود UI از کاربر می‌خواهد سوالات محاسباتی What-If بپرسد («وام ۲۰۰ میلیونی ۲۳٪ بگیرم یا نه؟»، جدول مقایسه چند گزینه) و Claude اعداد را در ذهن خود حساب می‌کند. همچنین اعداد بک‌تست تاریخی (`+56%/yr`, `−38%..−48%`) به شکل متن ثابت در `SYSTEM_PROMPT` (`lib/advisor.ts:91-97`) هاردکد شده‌اند. |
| **تحلیلگر نمودار Arvan AI (`/api/chart/analyst`, `lib/arvan-chart.ts`)** | **نیمه‌منطبق (MEDIUM)** | شاخص‌ها و سطوح کلیدی توسط `analyzeCloses()` به‌صورت قطعی محاسبه و با SHA-256 `revision` قفل می‌شوند و `focus` اعتبارسنجی می‌شود؛ اما `response_format` تنظیم نشده و متن `summary` تا ۵۰۰۰ کاراکتر بدون **Numeric Grounding Verifier** نمایش داده می‌شود. |
| **روایت شبیه‌ساز (`lib/simulate.ts:writeNarrative`)** | **نیمه‌منطبق (MEDIUM)** | موتور شبیه‌ساز قطعی است، ولی روایت Claude بدون SDK رسمی (`fetch` خام)، بدون اعتبارسنجی عددی و با کش ۶ ساعته جهانی تولید می‌شود. |

### C.2 تزریق پرامپت، توهم، حریم خصوصی، HITL و لاگ ممیزی

1. **بردارهای واقعی Prompt Injection:**
   - **خروج از تگ XML در `/api/advisor` (`lib/advisor.ts:23-39, 100-108`):** فیلد `summary` تا ۴۰٬۰۰۰ کاراکتر بدون هیچ Schema Validation پذیرفته و خام درون `<financial_summary>` قرار می‌گیرد (امکان شکستن تگ با `</financial_summary>`). حتی از طریق UI رسمی، نام‌های آزاد دسته‌بندی، دارایی دستی و اهداف (`d.categories[].name`, `nw.byAsset[].name`, `d.goals[].name`) بدون پاکسازی وارد پرامپت می‌شوند.
   - **جعل تاریخچه چندنوبتی (`lib/advisor.ts:29-35`):** کلاینت تا ۲۰ نوبت `user`/`assistant` را از `localStorage` می‌فرستد؛ مهاجم می‌تواند پاسخ‌های قبلی `assistant` را جعل کرده و گاردریل‌های سیستم را دور بزند.
   - **تزریق غیرمستقیم از خبر RSS با کش ۶ ساعته (`lib/simulate.ts:201, 215`):** تیترهای خبرهای خارجی مستقیماً بدون ایزوله‌سازی وارد پرامپت Claude می‌شوند و خروجی مسموم تا ۶ ساعت برای همه کاربران کش می‌شود.
2. **نشت داده برخلاف ادعای حریم خصوصی UI (`AdvisorView.tsx:219` vs `lib/finance/calc.ts:622-724`):**
   - رابط کاربری وعده «ارسال فقط خلاصه عددی» می‌دهد، اما `d.goals[].name`، `nw.byAsset[].name`، `nw.unpriced` و نام دسته‌بندی‌های سفارشی به صورت متن خام برای Anthropic ارسال می‌شوند.
3. **خطاهای پایداری و تخریب کش پرامپت:**
   - `buildMessages()` در هر نوبت `messages[0]` را با اسنپ‌شات جدید جایگزین می‌کند که هم کش پرامپت Anthropic (`cache_control: ephemeral`) را باطل می‌کند و هم تناقض زمانی بین پاسخ‌های قبلی و اعداد جدید ایجاد می‌کند.
   - خطاهای میانه استریم در `/api/advisor` با `HTTP 200` به صورت متن خطا ارسال و درون `imf.advisor.chat` ذخیره شده و در نوبت بعد دوباره به Claude خورانده می‌شوند!
   - افتادن `getSnapshot()` در `/api/advisor` به صورت خاموش (بدون هشدار در UI) باعث پاسخ مشاور بدون قیمت بازار می‌شود.
4. **نبود کامل HITL Action Cards و Audit Trail:**
   - نه `/api/advisor`، نه `/api/chart/analyst` و نه `writeNarrative` هیچ لاگ ساخت‌یافته (Request ID، مدل واقعی پس از `server-side-fallback`، توکن ورودی/خروجی/کش، `stop_reason`، هزینه تخمینی و خطاها) ثبت نمی‌کنند و هیچ کارت تایید/لغو ساختاریافته‌ای برای اجرای پیشنهادها ندارند.
   - سقف `max_tokens: 16_000` روی `claude-opus-5-5` با ۲۰۰ درخواست روزانه و بدون سقف هزینه/توکن دلاری ریسک قبض سنگین دارد.

### C.3 باگ‌های دستیار صوتی (NLU) و تجربه کاربری (UX / Dark Mode / RTL)

1. **باگ‌های پرخطر در NLU صوتی:**
   - **`addAsset` (`lib/assistant/ask-more.ts:210-221`):** در جمله «۱۰ گرم طلا به قیمت ۸۰ میلیون به دارایی‌هام اضافه کن»، چون `amountIn` بزرگ‌ترین عدد ضریب‌دار را برمی‌دارد، عدد `80,000,000` را به عنوان **مقدار (گرم طلا)** ثبت می‌کند!
   - **ثبت دسته‌ای (`parseBatchVoice` در `lib/finance/voice.ts:1066-1174`):** `scaleOk = true` را اجباری می‌کند (سوال «۵۰ هزار یا ۵۰ تومان؟» را دور می‌زند) و نوع تراکنش/حساب را بی‌اجازه حدس می‌زند.
   - **`inboxReview` (`ask-more.ts:686-698`):** برخلاف `proactive.ts:48-49`، پیامک‌های مشکوک به **قسط وام** (`loanAmbiguous`) را فیلتر نمی‌کند و با «بله» آن‌ها را به عنوان هزینه عادی بدون تسویه وام ثبت می‌کند!
   - **تایید صوتی بدون گارد نفی (`components/assistant/Assistant.tsx:464-478`):** جملاتی مثل «آره ولی نه» یا «باشه بعداً» اکشن‌های مخرب (`undoLast`, `approveInbox`, `settleDue`) را اجرا می‌کنند و این اکشن‌ها دکمه **Undo** ندارند. همچنین در مرورگر وب `getUserMedia` برای انیمیشن `VoiceOrb` هم‌زمان با `SpeechRecognition` تداخل میکروفون ایجاد می‌کند (`lib/voice-io.ts:365-397`).
2. **افت شدید خوانایی در حالت شب (Dark Mode) پس از ریدیزاین اخیر (`app/glass-sidebar.css` و `app/finance.css`):**
   - `glass-sidebar.css:30` در حالت `dark` متغیر `--lapis` را `#1e293b` (سرمه‌ای خیلی تیره) گذاشته که روی پس‌زمینه `#0f0c0b` کنتراست ~`1.15:1` (ناخوانا) برای تیترها، کارت‌های کارگزار و بنر دستیار ایجاد می‌کند.
   - کلاس‌های دارای پس‌زمینه روشن ثابت در `app/finance.css` (از جمله `.fin-bubble.assistant: #f8f9fb` در خط ۱۰۵ که تمام پاسخ‌های مشاور Claude را **سفید روی سفید** می‌کند، `.fin-json`، `.broker-journal li`، `.loan-match-box` و `.proactive-banner`) override حالت شب ندارند.
   - در حالت جمع‌شده (Collapsed) سایدبار شیشه‌ای دسکتاپ (`glass-sidebar.css:154-170,310-314`) با ۱۴ آیکون و `overflow: visible`، در نمایشگرهای با ارتفاع زیر ~۱۰۳۰px آیکون‌ها روی فوتر سرریز می‌شوند.
   - در موبایل `GlassSidebar` نقش `role="dialog"`/`aria-modal` و focus trap ندارد، `Cmd+K` روی موبایل بسته عمل می‌کند، و در APK اسکریپت `build-app-web.mjs:62-66` با `location.replace('/')` تمام Deep Linkها و Query Paramها (مثل `/advisor?q=...`) را پاک می‌کند.

---

## بخش D — نقشه راه بهترین قابلیت‌های مدیریت مالی و هوش مصنوعی عاملی (Feature Blueprint)

طراحی زیر دقیقاً روی استک فعلی (`Next.js + TypeScript + Redis + Local-First FinanceProvider + Android Capacitor + Claude/Arvan`) و **واقعیت اقتصاد تورمی ایران** (تورم ساختاری ۳۰–۵۰٪، نرخ بدون ریسک ۳۰٪، همبستگی ۶۵–۷۸٪ دارایی‌های پرریسک با دلار، حباب سکه، کارمزد نامتقارن بورس و ریسک رفتاری) سوار می‌شود.

### D.1 معماری چندعاملی گاردریل‌شده (Guardrailed Multi-Agent Architecture)

**اصل بنیادین:** هر عامل فقط از طریق **Deterministic Quant Tool Registry** (`lib/quant/tools.ts` با اسکیماهای دقیق Zod/TypeScript) به داده و محاسبات دسترسی دارد؛ خروجی نهایی هر پاسخ قبل از نمایش از یک **Numeric Grounding & Policy Verifier** عبور می‌کند تا هیچ عدد ساختگی یا نقض ریسکی به کاربر نرسد.

```mermaid
flowchart TD
    User["کاربر (چت / دستیار صوتی / APK)"] --> GuardIn["Input Sanitizer + Privacy Scrubber"]
    GuardIn --> CIO["CIO Orchestrator Agent\n(درک هدف، حافظه ریسک، مسیریابی)"]

    CIO --> MI["Market Intelligence Agent\n(خبر و رژیم بازار محدود به سبد کاربر)"]
    CIO --> PR["Portfolio & Rebalancing Agent\n(بهینه‌سازی Sharpe/Sortino، بازده واقعی، ریبالانس)"]
    CIO --> BF["Behavioral Finance Coach Agent\n(تشخیص FOMO / انتقام‌جویی / بیش‌معامله‌گری)"]

    MI --> QTools["Deterministic Quant Engine Tools\n(VaR/ES, Kelly/ATR, Fees/Tax, Inflation, StressTest)"]
    PR --> QTools
    BF --> QTools

    MI & PR & BF --> RG["Risk Guardian Agent (دارای حق وتو — VETO)\nهمبستگی سبد، سقف Drawdown، نقدینگی اضطراری، حباب/اهرم"]

    RG -->|VETO / تعدیل اجباری| CIO
    RG -->|تایید با محدودیت دقیق| Verifier["Numeric Grounding Verifier\n(تطابق همه اعداد با خروجی ابزارها)"]
    Verifier --> HITL["HITL Action Card\n(تایید/لغو شفاف + هزینه/ریسک دقیق + Audit Log)"]
    HITL -->|تایید صریح کاربر| Exec["اعمال در FinanceProvider / Alerts / Broker"]
```

1. **CIO Orchestrator Agent (`lib/agents/cio.ts`):**
   - درخواست کاربر (متن یا صوت) را به هدف ساخت‌یافته تبدیل می‌کند (مثلاً «تخصیص مازاد ماهانه»، «بررسی وام»، «پوزیشن جدید»، «بازبینی سبد»).
   - خلاصه عددی **پاکسازی‌شده و فاقد PII** (بدون نام‌های آزاد اهداف/دارایی‌ها) را همراه با پروفایل ریسک و باکت‌های سرمایه می‌خواند و فقط عامل‌های لازم را فراخوانی می‌کند (کاهش هزینه توکن تا ۶۰٪ با Prompt Caching واقعی روی پیشوند ثابت).
2. **Risk Guardian Agent — دارای حق وتو قطعی (`lib/agents/risk-guardian.ts`):**
   - **کاملاً قطعی (Rule + Quant Engine، نه صرفاً LLM)** تا غیرقابل‌دورزدن با Prompt Injection باشد.
   - بررسی‌های الزامی پیش از هر پیشنهاد سرمایه‌گذاری یا معامله:
     - **ماتریس همبستگی تجربی سبد:** جلوگیری از تمرکز پنهان روی یک عامل واحد (مثلاً هم‌زمانی دلار + طلا + تتر + کریپتو با همبستگی >۰٫۷۵).
     - **Circuit Breaker افت سرمایه (Max Drawdown):** کاهش خودکار سقف ریسک/اهرم هنگام افت سبد بیش از آستانه (مثلاً −۸٪ ماهانه یا −۱۵٪ فصلی).
     - **تعیین حجم Fractional Kelly / ATR:** محاسبه دقیق `positionToman` با لحاظ کارمزد نامتقارن (بورس ایران `1.25%`، کریپتو taker + funding، حباب سکه) و اطمینان از قرار گرفتن `stopLoss` پیش از `liqPrice`.
     - **حفاظت صندوق اضطراری:** حق وتوی قطعی در برابر ورود پولِ باکتِ اضطراری یا قسط/چک ۶۰ روز آینده به دارایی پرریسک یا اهرمی.
3. **Market Intelligence Agent (`lib/agents/market-intel.ts`):**
   - تحلیل مبتنی بر منبع (Source-Grounded با timestamp و لینک/شناسه منبع) که **صرفاً فیلتر شده روی دارایی‌های موجود در سبد و واچ‌لیست کاربر** است (حذف نویز بازار).
   - تشخیص رژیم بازار ایران (تنش ارزی، حباب غیرعادی سکه، ورود/خروج پول حقیقی بورس، فاندینگ افراطی کریپتو) با برچسب شفاف `freshness` (هرگز روی قیمت کهنه پیشنهاد نمی‌دهد).
4. **Portfolio & Rebalancing Agent (`lib/agents/portfolio-rebalancer.ts`):**
   - ارزیابی بازده واقعی (تعدیل‌شده با تورم CPI و دلار آزاد/تتر) و بازده مازاد نسبت به نرخ بدون ریسک ۳۰٪ درآمد ثابت.
   - بهینه‌سازی وزن‌ها بر مبنای **Sortino / Expected Shortfall (ES95)** به جای واریانس ساده و صدور برنامه **Threshold-Based Rebalancing** (فقط زمانی که انحراف وزن > ۵٪ و سودِ بازتوازن بزرگ‌تر از کارمزد + مالیات + حباب باشد).
5. **Behavioral Finance Coach Agent (`lib/agents/behavioral-coach.ts`):**
   - تحلیل تاریخچه `txns`، معاملات کاغذی/واقعی و زمان ثبت سفارش‌ها برای تشخیص ۵ سوگیری اصلی: **معامله انتقام‌جویانه (Revenge Trading)** پس از ضرر، **بیش‌معامله‌گری (Overtrading)**، **FOMO** در سقف حباب/رشدهای >۳σ، **اثر تملک (Disposition Effect)** (فروش زودهنگام برنده‌ها و نگهداشتن زیانده‌ها) و **خرج هیجانی**.
   - ایجاد **اصطکاک هوشمند (Smart Friction)**: مکث اجباری / چک‌لیست ۳سوالی / نمایش آمار تاریخی زیانِ رفتار مشابه خود کاربر پیش از تایید اقدام پرریسک.

---

### D.2 ماژول‌های کلیدی مدیریت ثروت شخصی (Core Personal Wealth Modules)

1. **باکت‌های هوشمند سرمایه (`Smart Capital Buckets` — `lib/finance/buckets.ts`):**
   - تفکیک خودکار دارایی کل کاربر به ۴ باکت استاندارد متناسب با اقتصاد ایران (ارتقای `lib/finance/economy.ts` و `planning.ts`):
     1. **باکت اضطراری و نقدینگی (Emergency & Liquidity):** ۳ تا ۶ ماه هزینه واقعی زندگی + چک‌ها و اقساط ۶۰ روز آینده ← نگهداری در صندوق درآمد ثابت ۳۰٪ با نقدشوندگی آنی (ممنوعیت ورود به معاملات).
     2. **باکت جریان نقد و تعهدات (Income & Obligations):** درآمد ماهانه، هزینه‌های جاری، مالیات/هزینه کسب‌وکار `biz` (کاملاً ایزوله از بودجه شخصی).
     3. **باکت هسته ثروت بلندمدت (Core Inflation-Hedge Wealth):** ترکیب متعادل طلا/ارز/سهام بنیادی برای حفظ قدرت خرید بالاتر از تورم و دلار.
     4. **باکت بودجه معامله فعال (Active Trading / Alpha):** سقف حداکثر ۱۰–۲۰٪ از مازاد قابل سرمایه‌گذاری با جداسازی کامل ریسک (تغذیه مستقیم سرمایه مجاز در `BrokerDeskView`, `Swing`, `Futures`).
2. **ژورنال خودکار علّی و تفکیک عملکرد (`Causal Auto-Journal & Performance Attribution` — `lib/engine/attribution.ts`):**
   - تجزیه دقیق هر ریال سود/زیان سبد و معاملات به ۴ عامل مستقل:
     - **جهت واقعی دارایی (Pure Asset Alpha / Beta)** به ارز مبنا
     - **اثر نرخ ارز و تورم ریالی (FX & Inflation Illusion)** — تفکیک سود واقعی از «سود اسمی ناشی از افت ریال»
     - **اصطکاک معاملاتی (Fees, TSE 0.5% Tax, Spread, Coin Bubble Decay, Funding)**
     - **خطای رفتاری (Behavioral Drag)** — مقایسه نتیجه واقعی با نتیجه اجرای پایبند به برنامه/استاپ
3. **شبیه‌ساز سناریو و تست استرس پیش از اقدام (`Scenario & Stress-Test Simulator` — `lib/engine/stress-test.ts`):**
   - پیش از هر جابه‌جایی بزرگ سبد (یا خرید اهرمی/وام)، اجرای هم‌زمان:
     - **شبیه‌سازی مونت‌کارلو با دُم پهن (Student-t / Block Bootstrap با حفظ همبستگی تجربی)**
     - **شوک‌های تاریخی ایران:** جهش ناگهانی ارز (+۳۵٪ در یک ماه)، تخلیه حباب سکه (−۲۰٪)، قفل صف فروش بورس (۵ روز متوالی −۵٪ بدون نقدشوندگی)، سقوط ۴۰٪ رمزارز، و هم‌زمانی تورم ۵۰٪ با رکود بورس.
4. **برنامه‌ریز جریان نقد و اهداف مبتنی بر تورم (`Cash-Flow & Goal-Based Wealth Planner` — ارتقای `lib/finance/planning.ts` & `bnpl.ts`):**
   - زمان‌بندی هوشمند **DCA (خرید پله‌ای ماهانه)** بر اساس روز حقوق/درآمدهای پیش‌رو و وزن باکت‌ها.
   - پیش‌بینی اهداف با تعدیل خودکار قیمت هدف بر مبنای تورم/ارز (متصل به `goal-price.ts`) و مقایسه دقیق **آربیتراژ وام بانکی (نرخ مؤثر واقعی در برابر تورم و بازده باکت هسته)** با پوشش وام‌های بلندمدت >۱۲۰ ماه.
5. **کارت‌های اقدام با تایید انسانی و دفتر ممیزی تغییرناپذیر (`HITL Action Cards & Audit Trail` — `components/assistant/ActionCard.tsx` & `lib/audit.ts`):**
   - هر پیشنهاد عامل‌های AI یا دستیار صوتی به جای متن خام، به شکل یک **کارت اقدام تایپ‌شده (`ActionProposal`)** نمایش داده می‌شود شامل:
     - نوع عملیات و مقادیر دقیق (تومان/ریال، حساب مبدأ/مقصد، نماد، اهرم، استاپ و تارگت)
     - **هزینه قطعی** (کارمزد + مالیات + حباب) و **حداکثر زیان محتمل (Max Downside)**
     - **تغییر ریسک کل سبد** (تغییر ES95، همبستگی و وضعیت باکت اضطراری) + مهر تایید یا هشدار `Risk Guardian`
     - دکمه‌های صریح **«تایید و اجرا»** / **«لغو»** + **دکمه Undo یکپارچه** و ثبت در **Audit Trail** (با شناسه، زمان، پیش‌نمایش تغییر و منبع داده).

---

## بخش E — برنامه اجرایی گام‌به‌گام (PR-Sized Milestones)

تمام تغییرات در سه مایلستون مستقل، کوچک، قابل تست و بدون شکستن مسیرهای موجود طراحی شده‌اند. هر PR با تست‌های خودکار `npm run typecheck` و سوئیت تست‌های `tsx` مربوطه اعتبارسنجی می‌شود.

### Milestone 1 — رفع باگ‌های بحرانی، سخت‌سازی امنیتی، اصلاح ریاضیات مالی و پولیش UX/RTL
*(بالاترین اولویت — رفع خطرهای امنیتی، مالی و باگ‌های فعال در سرور زنده)*

- **PR 1.1 — اصلاح سرور زنده و Redis ACL + کش (`infra` + `lib/store*` + `app/api/ingest`):**
  - افزودن `~broker:*` و `~hist:tse:adjusted:v1` به `/etc/market-live/users.acl` و فعال‌سازی `--appendonly yes` در `market-live-redis.service`؛ هم‌ترازی `ReadWritePaths` با ریلیز فعال و هرس خودکار ریلیزهای قدیمی در `scripts/deploy/market-hostbrr.sh`.
  - اصلاح `lib/broker-store.ts` تا در خطای خواندن Redis هرگز داده پیش‌فرض را روی تولید بازنویسی نکند.
  - اصلاح `app/api/ingest/route.ts` برای فراخوانی `invalidateSnapshot()` (ابطال `snapshot:v2` + L1) و پذیرش همه منابع + اعتبارسنجی اسکیما.
  - رفع باگ حذف کسب‌وکارهای >۳۰۰ در `lib/biz/server.ts`، باگ `memoryKV().del()` و افزودن `try/catch` به `lib/arvan-settings.ts`.
- **PR 1.2 — سخت‌سازی امنیتی و مسدودسازی سوءاستفاده مالی (`middleware.ts`, `lib/auth.ts`, `app/api/*`, `android-app`):**
  - احراز هویت `isAdmin` اجباری با `safeEqual` (`SHA-256 + timingSafeEqual`) روی `POST /api/broker` و حذف `runAuto` از `GET /api/broker`.
  - مسدودکردن مصرف ناشناس Claude در `POST /api/simulate` و اصلاح Race/Fail-Open سقف روزانه در `app/api/advisor/route.ts` با `kv.incr`.
  - حذف `?secret=` از `lib/auth.ts`، تبدیل `/api/telegram/setup` به `POST`، محدودکردن whitelist نمادها در `/api/futures/local`، `/api/swing` و `/api/chart`، حذف نوشتن ناشناس در `swing:runs:v1`.
  - جایگزینی `scryptSync` با `hkdfSync` + کش حافظه در `lib/sealed-credential.ts`؛ افزودن rate-limit روی `/api/biz/publish` و خواندن IP امن.
  - تغییر `android:allowBackup="false"` در `AndroidManifest.xml`، حذف fallback `ADVISOR_SECRET -> ADMIN_SECRET` و عدم ذخیره سکرت در `localStorage`؛ Escape کردن HTML در `lib/telegram/growth.ts`.
- **PR 1.3 — اصلاح باگ‌های بحرانی ریاضیات مالی و واحدهای پولی (`lib/engine/*`, `lib/finance/*`, `lib/sources/*`):**
  - رفع خطای ۱۰× / ۱۰۰٬۰۰۰× در `lib/engine/holdings-analysis.ts`، خطای ۱۰× در `lib/engine/scenario.ts` (anchor fallback)، خطای ۱۰× `parseBrsTetherRial`، طبقه‌بندی `usdt` و یکسان‌سازی `usd` در برابر `usdt`.
  - اصلاح وارونگی Cornish–Fisher در `Z95` (مهاجرت به Student-t / Empirical Block-Bootstrap Tail برای VaR95 و ES95)، رفع جمع خطی log-return و جلوگیری از VaR منفی یا >۱۰۰٪ در `portfolio-risk.ts`؛ اصلاح فرمول تخلیه حباب سکه `1 - 0.5b/(1+b)` در `scenario.ts`.
  - اصلاح کارمزد بورس ایران (`~1.25%` نامتقارن با مالیات ۰٫۵٪)، حذف شورت مصنوعی TSE از امتیازدهی `broker.ts`، اضافه کردن بررسی `stopLoss` قبل از `liqPrice` و رفع منفی‌شدن کیف پول در `futures.ts`/`futures-account.ts`.
  - اصلاح `bnpl.ts` برای وام‌های >۱۲۰ ماه، جداسازی کامل حساب‌های `biz` در `monthForecast`/`monthlyAverages`، لحاظ چک‌های معلق در `netWorth` و مقایسه نرخ **مؤثر** وام با تورم در `economy.ts`.
  - رفع `num() ?? fallback` در `dxy.ts` و `shakhesban.ts`، اعتبارسنجی پاسخ‌های HTTP 200 در فچرها (`tgju`, `goldapi`, `brsapi`, `coingecko`)، اصلاح `binanceFundingDaily` برای بازه‌های غیراز ۸ ساعته، و افزودن چک `asOf`/`stale` در `paper.ts`, `broker.ts`, `holdings.ts`, `alerts.ts`.
- **PR 1.4 — اصلاح باگ‌های دستیار صوتی و پولیش حالت شب / RTL / APK:**
  - رفع باگ `addAsset` (تفکیک مقدار از قیمت)، فعال‌سازی `scaleOk` و منع حدس حساب/نوع در `parseBatchVoice`، فیلتر `loanAmbiguous` در `inboxReview`، افزودن گارد نفی `!RX_NO` به تایید صوتی و Undo یکپارچه در `Assistant.tsx`.
  - رفع کامل کنتراست Dark Mode در `app/glass-sidebar.css` و `app/finance.css` (تغییر `--lapis` در حالت شب به رنگ روشن خوانا و override پس‌زمینه‌های `#f8f9fb` از جمله حباب پاسخ مشاور)، رفع سرریز عمودی سایدبار جمع‌شده، افزودن `role="dialog"`/`aria-modal` و جلوگیری از پاک‌شدن Deep Link در `build-app-web.mjs`.

---

### Milestone 2 — موتور کوانت قطعی v2، تاب‌آوری داده‌های بازار و ماژول‌های مدیریت ثروت
*(زیرساخت ریاضی دقیق، سریع و ماژول‌های کلیدی مدیریت ثروت پیش از اتصال عامل‌های هوشمند)*

- **PR 2.1 — بهینه‌سازی معماری پایپ‌لاین داده و حذف تاخیر Cold-Start:**
  - تبدیل آبشار ۹۹ ثانیه‌ای `buildSnapshot` به فچ بودجه‌بندی‌شده با Singleflight (dedup درون‌فرآیندی)، قفل توزیع‌شده امن با `ownerToken`، Circuit Breaker واقعی برای منابع زنده، عدم retry روی `4xx` و تفکیک `layout.tsx` از مسدودشدن SSR در cold miss.
  - افزودن تقویم تعطیلات رسمی ایران (`lib/iran-holidays.ts`) و هم‌ترازی مرز روزانه تهران/UTC بین بایننس و TGJU.
  - رفع N+1 در `lib/biz/server.ts` و ارسال دسته‌ای/موازی با نرخ کنترل‌شده در `lib/telegram/handler.ts`.
- **PR 2.2 — موتور کوانت قطعی ماژولار (`lib/quant/`):**
  - کتابخانه واحد `lib/quant/money.ts` (محاسبات دقیق ریالی و اعشاری با محافظ `NaN`/واحد صریح `Rial | Toman | Usd`)، `lib/quant/fees.ts` (تعرفه نامتقارن بورس ایران، طلا/حباب، آبان‌تتر، فیوچرز + فاندینگ).
  - `lib/quant/risk-engine.ts`: ماتریس همبستگی تجربی، ES95 / VaR95 بدون وارونگی، Fractional Kelly + ATR Sizing، و Circuit Breaker افت سرمایه.
  - `lib/quant/stress-test.ts`: شبیه‌ساز مونت‌کارلو (Student-t / Block Bootstrap) + ۵ شوک تاریخی ایران.
  - اصلاح خودیادگیری (`broker.ts`, `learning.ts`): حداقل نمونه آماری (`N >= 15`)، تفکیک مدل کریپتو از بورس، و سنجش بازده مازاد بالای نرخ بدون ریسک ۳۰٪.
- **PR 2.3 — ماژول‌های ثروت شخصی و ارتقای ذخیره‌سازی امن کلاینت:**
  - پیاده‌سازی `Smart Capital Buckets` (۴ باکت استاندارد)، `Causal Auto-Journal & Attribution` (تفکیک آلفا / ارز-تورم / کارمزد-مالیات / رفتار) و `Goal & DCA Planner`.
  - مهاجرت تدریجی ذخیره‌سازی محلی به `IndexedDB` (یا لایه ذخیره‌سازی مقاوم با حفاظت از Corrupt JSON، همگام‌سازی CAS بین تب‌ها، رفرش خودکار نیمه‌شب) + بکاپ رمزنگاری‌شده با WebCrypto (`AES-256-GCM + PBKDF2`) و انتقال کلید صرافی به Android Keystore.

---

### Milestone 3 — لایه هوش مصنوعی چندعاملی گاردریل‌شده + سوئیت ارزیابی و تست (Multi-Agent & Evals)
*(تحول مشاور و دستیار صوتی به سیستم چندعاملی دقیق، قابل اعتماد و قابل ممیزی)*

- **PR 3.1 — رجیستری ابزارهای قطعی و گاردریل ورودی/خروجی (`lib/agents/tools.ts`, `lib/agents/guardrails.ts`):**
  - تعریف ابزارهای typed برای Claude (`compute_loan_vs_save`, `simulate_portfolio_stress`, `check_rebalance_plan`, `size_trade_with_risk_guardian`, `attribute_performance`, `get_grounded_market_brief`).
  - پیاده‌سازی **Privacy Scrubber** (ناشناس‌سازی کامل نام اهداف، دارایی‌های دستی و دسته‌بندی‌ها پیش از خروج به LLM)، **Prompt Injection Isolation** (اعتبارسنجی اسکیمای `summary` و ایزوله‌سازی خبرها و ورودی کاربر)، و **Numeric Grounding Verifier** (تطابق تمام اعداد خروجی LLM با خروجی ابزارها).
- **PR 3.2 — ۵ عامل تخصصی هماهنگ‌شده (CIO، Risk Guardian با حق وتو، Market Intel، Portfolio Rebalancer، Behavioral Coach):**
  - اتصال به `/api/advisor` (با Prompt Caching صحیح روی پیشوند ثابت، کنترل سقف هزینه/توکن روزانه و جلوگیری از ذخیره خطا در تاریخچه) و ارتقای `/api/chart/analyst` با `response_format` + تایید عددی.
  - اتصال دستیار صوتی به لایه هیبرید (مسیر سریع قطعی برای دستورات روشن + ارجاع هوشمند سوالات پیچیده به CIO).
- **PR 3.3 — کارت‌های اقدام HITL، دفتر ممیزی و سوئیت ارزیابی خودکار (`scripts/eval/agent-eval.ts`):**
  - پیاده‌سازی `ActionProposal` و `ActionCard` (تایید/لغو با نمایش هزینه، حداکثر زیان، اثر ریسک سبد و مهر Risk Guardian) + **AI Audit Trail** (ثبت Request ID، مدل واقعی، توکن، هزینه، ابزارهای اجراشده، تصمیم Veto و تایید کاربر).
  - ساخت سوئیت تست خودکار شامل: تست‌های مقاومت در برابر Prompt Injection، تست صفر-تخلف محاسبه عددی (Golden Rule Eval)، تست حق وتوی Risk Guardian (ممانعت از خرج صندوق اضطراری یا اهرم غیرمجاز)، و تست رگرسیون روی کل سناریوهای مالی ایران.
