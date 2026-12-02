# dark-16-baileys

العربية | [English](./README.md)

ابنِ بوت واتساب في دقائق. مكتبة خفيفة فوق [`@whiskeysockets/baileys`](https://github.com/WhiskeySockets/Baileys) الرسمية **الإصدار 6.7.24** (بدون نسخ معدّلة). تكتب كل أمر في ملف مستقل، والمكتبة تتولى الاتصال وإعادة الاتصال والصلاحيات والـ cooldown وتحديد المعدل وحفظ الحالة ومعالجة الأخطاء.

> **غير رسمية.** واتساب لا يوفر واجهة بوت مجانية للحسابات الشخصية، وأتمتة الحساب قد تؤدي إلى حظره. استخدم رقمًا احتياطيًا ولا ترسل رسائل مزعجة. المشروع غير تابع لواتساب أو Meta.

## التثبيت

```bash
npm install dark-16-baileys
```

يحتاج Node.js 20 أو أحدث. الحزمة ESM فقط (`import`).

## بداية سريعة (10 أسطر)

```js
import { createBot } from 'dark-16-baileys'

const bot = createBot({
  sessionDir: './session',
  config: { owners: ['201001234567'], commandsDir: './commands', hotReload: true }
})
bot.on('ready', () => console.log('online'))
await bot.start() // امسح الـ QR من الطرفية
```

شغّله، ثم من واتساب: الأجهزة المرتبطة > ربط جهاز، وامسح الـ QR. أرسل `.ping` أو `.help` لرقم البوت.

للربط بكود بدل QR: `config: { auth: { pairingNumber: '201001234567' } }`.

## كتابة أمر (Plugin)

ملف واحد لكل أمر داخل `commandsDir`.

```js
// commands/echo.js
export default {
  name: 'echo',                // مطلوب
  aliases: ['say'],
  category: 'fun',             // لتجميع الأوامر في .help
  description: 'يكرر نصك',
  permission: 'user',          // 'user' | 'admin' (مشرف المجموعة) | 'owner'
  cooldown: 3,                 // ثوانٍ لكل مستخدم
  groupOnly: false,
  async handler(ctx) {         // مطلوب
    if (!ctx.rest) return ctx.reply('الاستخدام: .echo <نص>')
    await ctx.reply(ctx.rest)
  }
}
```

الملفات التي تبدأ بـ `_` تُتجاهل. الملف الخاطئ يُسجَّل خطؤه ويُتخطى وباقي الأوامر تعمل. مع `hotReload: true` يُعاد تحميل الملف عند حفظه، وإذا كان فيه خطأ تبقى النسخة القديمة شغالة.

## الـ ctx

| | |
|---|---|
| `ctx.text` `ctx.args` `ctx.rest` `ctx.command` | الرسالة بعد التحليل |
| `ctx.jid` `ctx.sender` `ctx.isGroup` `ctx.isOwner` | من وأين |
| `ctx.reply(...)` | رد مع اقتباس الرسالة |
| `ctx.replyWithFooter(text)` | رد مع إضافة `config.footer` |
| `ctx.sendButtons({ text, buttons, onSelect })` | أزرار مع بديل نصي مرقّم تلقائي |
| `ctx.sendMedia(source, { caption })` | صورة/فيديو/صوت/ستيكر/ملف، النوع يُكتشف تلقائيًا |
| `ctx.state.get/set` | حالة لكل محادثة تُحفظ في `session/state.json` |
| `ctx.newsletter.*` | أدوات القنوات |
| `ctx.sock` `ctx.msg` | كائنا Baileys الخام |

## Middleware

```js
bot.use(async (ctx, next) => {
  if (ctx.state.get('muted')) return // توقف هنا
  await next()
})
```

المدمج بالترتيب: **مكافحة السبام** (أكثر من 8 رسائل في 5 ثوانٍ = كتم 30 ثانية)، ثم **تحديد المعدل** (5 أوامر كل 10 ثوانٍ لكل مستخدم)، ثم الـ middleware الخاص بك، ثم صلاحية الأمر والـ cooldown. المالك مستثنى.

**الأخطاء:** كل خطأ في أمر أو middleware يصل لمكان واحد: يُسجَّل، ويُمرَّر إلى `config.onError`، ويُطلق حدث `botError`، ويستلم المستخدم رسالة `messages.error`. لا يمكن لخطأ داخل `onError` أو فشل الرد أن يوقف البوت.

## أزرار تعمل دائمًا

أزرار واتساب غير موثوقة، لذلك `sendButtons` يرسل افتراضيًا **قائمة نصية مرقّمة**. يرد المستخدم بالرقم فيعمل `onSelect` (أو يُعالَج `id` الزر كرسالة، فـ `{ id: '.help' }` يشغّل `.help`).

```js
await ctx.sendButtons({
  text: 'اختر',
  buttons: ['نعم', 'لا'],
  onSelect: (btn) => ctx.reply(`اخترت ${btn.text}`)
})
```

الوضع `buttons.mode: 'auto'` يجرب الأزرار الأصلية أولًا (حتى 3) ويرجع للنص فقط إذا فشل الإرسال. قد يقبل الخادم الأزرار ولا تظهر على هاتف المستخدم، ولا توجد طريقة لاكتشاف ذلك. الافتراضي `'text'` هو الأكثر ثباتًا. القوائم تنتهي بعد دقيقتين.

## القنوات (Newsletters)

```js
await bot.newsletter.metadata('https://whatsapp.com/channel/0029Va...') // أو الكود وحده
await bot.newsletter.follow('0029Va...')                  // كود أو رابط أو JID
await bot.newsletter.fetchMessages('120363...@newsletter', { count: 20 })
await bot.newsletter.send('120363...@newsletter', { text: 'مرحبا' }) // فقط لقناتك
```

`config.followChannel` يتابع قناة واحدة مرة واحدة عند أول اتصال. الافتراضي قناة المؤلف، واجعلها `null` لإيقاف ذلك. و`channelInvite` يرسل رابط الانضمام مرة واحدة لكل محادثة خاصة تراسل البوت أول مرة:

```js
import { createBot, channelInvite } from 'dark-16-baileys'

const bot = createBot({ sessionDir: './session' })
bot.use(channelInvite({ link: 'https://whatsapp.com/channel/0029VbE2aom8aKvB4UNDyE22', text: 'انضم إلى قناتنا:' }))
```

يمكن أن يحتوي `text` على `{link}`، وإن لم يحتوِ رابطًا يُضاف الرابط في سطر منفصل. تُتجاهل المجموعات والقنوات، وتُحفظ العلامة في `ctx.state` فلا تتكرر الدعوة بعد إعادة التشغيل.

## الإعدادات

كلها اختيارية. مرّر `config: {...}` و/أو `configFile: './bot.config.json'`. الأولوية: الافتراضي < الملف < `config`.

المفاتيح الأهم: `prefix`, `owners`, `commandsDir`, `hotReload`, `footer`, `defaultCooldown`, `rateLimit`, `antiSpam`, `reconnect`, `auth`, `buttons`, `followChannel`, `messages` (كل النصوص قابلة للترجمة), `onError`. القائمة الكاملة بالقيم الافتراضية في جدول [README.md](./README.md) وفي `types/index.d.ts`.

## سلوك الاتصال

- إعادة اتصال تلقائية بتأخير متزايد (1 ث، 2 ث، 4 ث ... حتى 60 ث مع عشوائية بسيطة)، ويُصفَّر العداد بعد الاتصال.
- الكود 515 (طلب إعادة تشغيل، طبيعي بعد الربط) يعيد الاتصال فورًا.
- تسجيل الخروج (401) أو استبدال الجلسة (440) أو المنع (403): **لا** تتم إعادة الاتصال، ويصلك حدث `logged-out` أو `fatal`. بعد الخروج احذف مجلد الجلسة واربط من جديد.
- `await bot.stop()` أو Ctrl+C: إيقاف إعادة الاتصال، إغلاق الاتصال، حفظ الحالة.

## بوت جاهز للتجربة

المجلد `examples/basic` فيه بوت كامل (echo، قائمة أزرار، معلومات قناة، أوامر مشرف ومالك).

```bash
npm install
OWNER_NUMBER=201001234567 npm run example
```

## الاختبارات

`npm test` يستخدم sockets وهمية فقط، ولا يلمس أي حساب واتساب حقيقي.

## النشر على npm

1. تأكد أن الاسم متاح: `npm view dark-16-baileys` (خطأ 404 يعني متاح). الاسم في `package.json` بأحرف صغيرة فقط.
2. غيّر `ModyAlmothawer` في `repository` و`bugs` و`homepage` إلى حساب GitHub الحقيقي، وراجع `author` والترخيص.
3. `npm install && npm test && npm run typecheck`
4. `npm pack --dry-run` وتأكد أن الملفات فقط: `src` و`types` و`README*.md` و`LICENSE` و`CHANGELOG.md`.
5. `npm login` (فعّل التحقق بخطوتين أولًا).
6. `npm publish --access public`
7. `git tag v0.1.0 && git push --tags`. للإصدارات التالية: `npm version patch` أو `minor` قبل النشر.

## ما الذي لا تفعله النسخة 0.1 بعد

لم تُجرَّب إلا على sockets وهمية، ولم تُختبر على حساب واتساب حقيقي، فسلوك الربط وإعادة الاتصال بعد انقطاع حقيقي وقراءة مشرفي المجموعات والأزرار الأصلية واستدعاءات القنوات مبني على أنواع ومصدر Baileys 6.7.24 وليس مثبتًا عمليًا. فحص المالك والمشرف يعتمد على أرقام الهاتف؛ الحسابات التي يعرضها واتساب بصيغة LID فقط قد لا تتطابق حتى تضيف أرقام الـ LID إلى `owners`. الحالة في ملف JSON واحد (مناسب للبوتات الصغيرة، لا لكتابة كثيفة أو أكثر من عملية). حدود المعدل والـ cooldown في الذاكرة وتُصفَّر عند إعادة التشغيل. لا يوجد محوّل قاعدة بيانات، ولا وضع متعدد الحسابات، ولا أداة تنزيل وسائط واردة، ولا قوائم/استطلاعات/carousel، ولا نسخة CommonJS، ولا تحويل ستيكر/صوت (يحتاج ffmpeg). وBaileys نفسها قد تتعطل عندما يغيّر واتساب البروتوكول.

## الترخيص

MIT
