# Toil — minimal revision

**Current architecture:** [Gemini-only cloud backend](CLOUD-DEPLOY.md). Production inference uses Gemini on the server. A Node.js container replaces the prior PyTorch deployment; there is no local speech model required.

**Current setup:** [Local Mongolian speech recognition](LOCAL-SPEECH.md). The legacy speech-provider instructions below are historical; the live studio now uses local PyTorch speech recognition.

Start with [START-HERE.md](START-HERE.md). The final UI uses MN/EN, a two-word opening and a new textured human. Original capture, provider, evidence, extension and storage flows are retained. See [redesign details](docs/REDESIGN.md) and [current validation](docs/VALIDATION-MINIMAL.md).

The documentation below is the original 0.5 project documentation. Historical screenshots and release reports predate this interface revision.

---

# Toil AI · Ярианаас нотолгоо руу

Toil AI нь үзэж буй яриагаа текст, Монгол орчуулга болон тухайн өгүүлбэрийн нотолгоотой хамт унших локал workspace. Энэ хувилбар нь өгсөн төслийн TypeScript код, AudioWorklet, voice gate, API proxy, transcript contract, fact-check policy болон тестүүдийг үргэлжлүүлэн ашиглаж, үндсэн студийг шинэчилсэн.

0.5 хувилбар нь дулаан хар суурь, том bold **Times New Roman** гарчиг, уншихад эвтэйхэн serif текст болон бодит цагт дүрслэх 3D цэгэн биеттэй. Зүүн талд сонсох орчин болон аудио оролт, баруун талд тогтвортой ID-тай transcript feed байна. Давхарласан card-уудыг хүрээгүй текст, нарийн шугамаар сольсон. Удирдлагууд Монгол үсгийн ӨөҮү дэмждэг, лицензтэй Noto Sans ашиглана; Times New Roman нь төхөөрөмжийн system font тул Windows-ийн font файлыг багцад хуулж түгээгээгүй.

Цэгэн биет нь native WebGL2 shader ашиглаж, өргөн орчинд эхлээд 36,000, нарийн орчинд 18,000 цэгээр зурагдана. Дугуй, гэрэлтэй ширхэгүүд болон нугалаас нь бодит цагт өөрчлөгдөж, зөөлөн дулаан хүрээний гэрэл, давтагдах тооцоотой нарийн тоосон ширхэгүүд дүрслэлийг дэмжинэ. Эдгээр чимэглэл нь аудио ирсэн гэсэн төлөв биш. Ачааллаас хамаарч цэгийн тоо багасч болно; бүх төхөөрөмжид ижил FPS амлахгүй. WebGL2 боломжгүй үед CPU-проекцтой Canvas 2D fallback ажиллана. Өмнөх Lora font asset болон OFL лиценз нь багцын түүхэн эхэд хадгалагдсан боловч одоогийн display/prose CSS нь Times New Roman ашиглана. Энэ нь Claude-ийн яг ижил фонт гэсэн мэдэгдэл биш.

Цэгэн биетийн чимэглэлийн суурь хөдөлгөөнөөс тусдаа бодит аудио хариу үйлдэл бий. Төхөөрөмж дээрх PCM-ээс нам, дунд, өндөр давтамжийн энерги, дууны эхлэлийн өсөлт, ярианы зурвасын энергийг хэмжиж, пүршний хөдөлгөөнөөр биетийн өөр өөр хэсгийг зөөлөн өөрчилнө. Орчуулга эсвэл provider-ийн текстээр хуурамч аудио хөдөлгөөн үүсгэхгүй. Pause, Stop болон аудио тасрахад хариу үйлдэл намдана.

Бөмбөлгийг чирж хоёр тэнхлэгээр эргүүлнэ; тавихад эргэлт нь аажмаар намдана. Focus өгөөд сумтай товчоор эргүүлэх, **Home**-оор анхны байрлалд буцах, **Space** эсвэл дэлгэцийн товчоор автомат эргэлтийг зогсоох/үргэлжлүүлэх боломжтой. Reduced motion үед автомат хөдөлгөөнгүй боловч гараар удирдах боломж хэвээр. Дэлгэрэнгүй: [0.5 өөрчлөлт](docs/CHANGES-0.5.md).

Чөлөөт горимд бөмбөлөг viewport дээр тунгалаг давхаргаар гарч, цаадах хуудас харагдсаар байна. Энгийн чирэлт нь төвийг зөөлөн пүршний хөдөлгөөнөөр зөөнө; **Alt + чирэлт** эсвэл сумтай товч нь эргүүлнэ. **Escape** эсвэл **Буцах** товчоор үндсэн байрлалд буцна. Эргэлт зогсоох, reset удирдлагууд хэвээр. Чимэглэлийн жижиг индексүүдийг хасаж, шаардлагатай төлөв, тайлбар, талбарын шошгуудыг 11–12 px буюу түүнээс дээш болгосон.

Partial текст эцсийн текстээс ялгаатай харагдана. Орчуулга, шалгалт нь бэлэн болсон өгүүлбэрийн доор асинхроноор нэмэгдэнэ. Хуучин хэсэг уншиж байхад feed автоматаар доош татахгүй; шууд хэсэг рүү буцах удирдлагатай.

## Ажиллуулах

Node.js 22+ шаардлагатай. Энэ ажлын хуулбарт dependency болон build бэлэн байна. Windows дээр **START-TOIL.cmd**-ийг нээнэ. Launcher provider key асуухгүй, dependency суулгахгүй; build файл байхгүй үед суусан build tool-оор бэлтгэнэ. Терминалыг ашиглах хугацаандаа нээлттэй байлгана.

Терминалаас:

```powershell
cd C:\Users\USER\Documents\Codex\2026-10-23\ui\outputs\toil-ai
node scripts/start.mjs
```

Chrome эсвэл Edge дээр **http://127.0.0.1:8787** нээнэ. `--no-open` сонголт browser-ийг автоматаар нээхгүй. Хуучин `START-TOL.cmd` мөн ажиллана. Код зассаны дараа `node scripts/build.mjs` ажиллуулаад серверээ дахин эхлүүлнэ.

Key байхгүй үед интерфейс болон ил тод тэмдэглэсэн **Жишээ** горимыг үзэж болно. Энэ нь бодит яриа таньсан мэт дүр эсгэхгүй. Live үйлчилгээ бүрийн тохиргоо дутуу төлөв харагдана.

## Аудио оруулах

1. **Үзэж буй tab:** YouTube, парламент эсвэл мэдээний хуудсаа үргэлжлүүлэн үзнэ. Студийн **Chrome-д холбох** хэсгээс extension-ийг суулгаж, нэг удаагийн кодоор локал сервертэй холбоно. Дараа нь тухайн tab дээр Toil toolbar-ийг дарж **Энэ tab-ийг сонсох**-ыг сонгоно. Холбоос хуулах шаардлагагүй.
2. **Студиос tab-ийн дуу авах:** browser-ийн сонголтоос тухайн **Chrome tab**-аа сонгож **Share tab audio**-г асаана. Бүх дэлгэц эсвэл window сонгохгүй.
3. **Микрофон:** микрофоны оролт сонгоод browser-ийн зөвшөөрлийг өгнө. Headphone ашиглах нь гаднаас давхар дуу орохоос сэргийлнэ.
4. **Файл:** browser тайлж чадах аудио/видео файл сонгоно. Файл төхөөрөмж дээр бодит хугацаагаар тоглож, ярианы PCM хэсгүүд ижил pipeline руу явна. Файлыг бүхлээр нь серверт хадгалахгүй.

Студи эсвэл өргөтгөлөөр сонсож байхдаа **Яригч сонгох** дээр дарж нэр оруулна. Яригч солигдоход Toil өмнөх аудио хэсгийг дуусгаж, шинэ хэсэг болон түүнээс гарах дүгнэлтүүдэд сонгосон нэрийг онооно. Гараар оноохоо болихдоо **Автомат**-ыг сонгоно.

Тухайн сонсголд оруулсан нэрийг дахин бичихгүйгээр яригчийн жагсаалтаас сонгож болно.

**Дүгнэлт шүүх** хэсгээс **Зөрчилтэй** эсвэл **Дэмжигдсэн**-ийг сонгож болно. Шалгаж буй болон нотолгоо хүрэлцээгүй мэдэгдлийг **Бүгд** дотроос харна.

Эх сурвалж хайж байх үед илэрсэн мэдэгдэл **Эх сурвалжаар нягталж байна** гэсэн төлөвтэй харагдана. Шалгалт дууссаны дараа дүгнэлт гарч, тайланд орно.

Үзэж буй tab дээрх өргөтгөл нь үндсэн зам. Шаардлагатай үед **Видео эсвэл эфирийн холбоос нээх** эвхэгддэг хэсэгт нийтэд нээлттэй HTTPS холбоос оруулж болно. Зөвшөөрөгдөх URL-ийг шинэ tab-д нээнэ; эндээс аудиог татах, автоматаар сонсох, transcript үүсгэхгүй. Шинэ tab дээр Toil toolbar-ийг дарна, эсвэл студиос тэр tab-ийн дууг хуваалцана.

Өргөтгөлийн автомат самбар анх унтраалттай; хэрэглэгч сонгосон сайтын эрхийг зөвшөөрч асаасан үед media илрэхэд самбар гарч болно. **Самбар өөрөө гарч ирэх нь аудио дамжуулж эхэлсэн гэсэн үг биш.** Chrome-ийн tab capture-ийг эхлүүлэхэд хэрэглэгчийн toolbar үйлдэл шаардлагатай. Сайтын зөвшөөрөл болон автомат самбарыг өргөтгөлийн тохиргооноос удирдана.

Түр зогсоох нь одоогийн яриаг commit хийгээд аудио авахыг зогсооно; үргэлжлүүлэх нь ижил холболтыг ашиглана. Гадаад tab дээрх видео өөрөө үргэлжлэн тоглож байж болох тул timestamp offset-ийг тохируулна. Timestamp нь frame түвшинд видео sync баталгаажуулсан утга биш. Uploaded media өөрийн player-ийн цагаар холбогдоно. Stop нь аудио capture-ийг нэн даруй хаана; харагдаж буй transcript үлдэнэ.

## Gemini болон Chimege тохируулах

Төслийн үндсэн **.env.example**-ийг **.env** болгон хуулж зөвхөн шаардлагатай key-үүдийг нэмнэ. `.env`-ийг хуваалцахгүй. Серверийг дахин эхлүүлж тохиргоог уншуулна. Gemini түлхүүрээ Mac дээр **SETUP-GEMINI.command**, Windows дээр **SETUP-GEMINI.cmd** нээж оруулна.

Gemini speech + evidence + Монгол орчуулга:

```dotenv
AI_PROVIDER=gemini
STT_PROVIDER=gemini
GEMINI_API_KEY=your_server_only_key
```

Chimege Монгол speech + Gemini evidence/орчуулга:

```dotenv
AI_PROVIDER=gemini
STT_PROVIDER=chimege
CHIMEGE_API_KEY=your_chimege_token
GEMINI_API_KEY=your_server_only_key
```

`STT_PROVIDER` нь evidence provider-оос тусдаа. Chimege зөвхөн Монгол хэлний сонголттой; English/auto-г үйлчилгээ дэмжиж байгаа мэт илгээхгүй. Gemini нь Монгол, English болон auto сонголтыг ашиглана. Монгол transcript-д давхар орчуулга үүсгэхгүй; English/гадаад текстийг Монгол хэл рүү орчуулна.

Зөвхөн Чимэгэ түлхүүр тохируулсан үед студи болон Chrome өргөтгөл Монгол яриаг бичиж, хадгалж чадна. Эх сурвалжаар баримт шалгахын тулд Gemini эсвэл OpenAI холболтоо тохируулж, Toil-оо дахин асаана.

Chimege-ийн албан HTTP үйлчилгээ рүү 16 kHz mono PCM16 WAV utterance илгээж, plain-text хариуг дарааллаар гаргана. Streaming endpoint зохиогоогүй; Chimege замд partial текст байхгүй. Gemini Live нь хэсэгчилсэн болон final speech transcript өгнө; Live сессийн дээд хугацаа арван минут. Account-ийн model access болон quota шаардана. Provider contract, timeout болон queue-ийн дэлгэрэнгүй: [docs/PROVIDERS.md](docs/PROVIDERS.md).

API key browser bundle, log эсвэл export-д ордоггүй. Browser зөвхөн provider тохируулагдсан эсэх болон локал серверийн access token авна. `TOL_API_TOKEN` нь Gemini/Chimege key биш. Development сервер loopback дээр ажиллана; production-д 32+ тэмдэгттэй token, exact HTTPS origins, HTTPS/WSS reverse proxy шаардлагатай. Энэ нь олон хэрэглэгчийн billing/identity систем биш.

## Нотолгоо болон хязгаар

Шалгалт зөвхөн final, шалгаж болох мэдэгдэл дээр эхэлнэ. Opinion, ирээдүйн таамаг болон контекстгүй ярианд хүчээр REAL/FAKE verdict өгөхгүй. Gemini evidence research нь бодит Google Search, provider citation URL, холбоотой search suggestions болон URL Context-оор амжилттай уншсан эх сурвалж шаарддаг. Дотоод model knowledge эсвэл search snippet ганцаараа баталгаа болохгүй. Эх сурвалжийн холбоос, тайлбар болон дүгнэлт тухайн transcript-ийн доор харагдана.

Одоогийн check-worthiness нь conservative heuristic. Олон claim-тай өгүүлбэрийг төгс задлах, speaker diarization, independently adjudicated evidence entailment болон unknown publication date-ийг баталгаажуулах ажил дуусаагүй. Хугацааны cutoff-д баталгаагүй огноотой live source ашиглан хатуу verdict гаргахгүй. Confidence percentage зохиохгүй.

**Энэ ажлын хүрээнд төлбөртэй бодит provider хүсэлт хийгдээгүй.** Бодит Монгол/English speech accuracy, WER, model access болон provider latency баталгаажаагүй. Fixture/mock тест нь бодит үйлчилгээний зөв ажилласны баталгаа биш. Өөрийн key-үүдийг тохируулсны дараа яриа → transcript → орчуулга → sourced verdict урсгалыг бодит бичлэгээр шалгана. Хэмжээгүй latency утга амлахгүй; transcript session timestamp, translation `durationMs`, fact-check `durationMs` нь тусдаа хэмжүүрүүд.

## Шалгах

```powershell
node scripts/check.mjs
node tests/e2e/studio.mjs
node tests/e2e/redesign.mjs
```

`check` нь ESLint, TypeScript, unit/integration тест болон build ажиллуулна. Studio browser runner нь responsive layout, transcript behavior, source disclosure, keyboard interaction болон error state-уудыг шалгахад зориулагдсан. Browser fixture болон unit mocks нь paid provider дууддаггүй.

Unit/integration coverage: auth/CORS/rate limit; provider response schema; real citation provenance; cutoff/abstention; timeout/retry/cancellation; Chimege WAV contract/order/backpressure; Gemini PCM resampling; microphone/tab/file capture glue; stable timestamps; pause/resume; old-session responses; no-op Mongolian translation; export escaping. Шинэ аудио тестүүд silence, synthetic tone, давтамжийн зурвас, onset, pause/stop reset-ийг шалгана. Canvas fixture нь бодит band утгууд өөр silhouette үүсгэх, stale audio намдах, reduced motion, visibility болон destroy cleanup-ийг шалгана. Эдгээр нь бодит хүний ярианы accuracy тест биш.

Одоогийн дизайн шалгалт болон browser download-ийн бодит хязгаар: [docs/VALIDATION-DESIGN.md](docs/VALIDATION-DESIGN.md). Эцсийн нийт тестийн тоог тухайн release-ийн шалгалтын үр дүнгээс авна.

## Кодын бүтэц

| Зам                       | Үүрэг                                                            |
| ------------------------- | ---------------------------------------------------------------- |
| `apps/demo`               | Үндсэн студи, source/player, transcript feed, capture client     |
| `apps/api`                | Сервер, key-үүд, auth, limits, provider adapter-ууд              |
| `apps/extension`          | Өгсөн төслийн Chrome extension capture/panel                     |
| `packages/contracts`      | Хүсэлт/хариу болон transcript schema                             |
| `packages/factcheck-core` | Claim extraction, evidence/verdict policy                        |
| `packages/mongolian-nlp`  | Текст normalization болон Монгол quantity handling               |
| `tests`                   | Offline provider/API/capture regression болон browser runner-ууд |

Өргөтгөлийг хэрэглэх бол `chrome://extensions` → Developer mode → Load unpacked → `dist/extension` сонгож, студийн нэг удаагийн кодоор холбоно. Зөвшөөрсөн сайтын автомат самбар нь opt-in; бодит дуу дамжуулалт toolbar-оос эхэлнэ. Browser studio нь бие даасан микрофон, tab болон файл оролттой хэвээр.

Архитектур: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Privacy/security болон эх төслийн өмнөх provenance/legal тэмдэглэлүүд `docs/` дотор хадгалагдсан; тэдгээрийн түүхэн хувилбарын UI болон test тоонууд энэ шинэ build-ийн баталгаажуулалтын тайланг орлохгүй.
