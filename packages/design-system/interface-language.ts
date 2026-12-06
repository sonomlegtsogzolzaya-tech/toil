/** Shared presentation-only translation. Speech, evidence and saved content stay intact. */
export type InterfaceLanguage = 'mn' | 'en';
const messages = new Map<string, string>(
  `
Бэлэн|Ready
Холбоос|Link
Жишээ. Шууд биш.|Example. Not live.
Сонс.|Listen.
Нягтал.|Verify.
Эхлэх|Begin
Сонсгол|Session
Шууд|Live
Эх үүсвэр|Source
Хэл|Language
Оруулах|Upload
Татах|Export
Буцах|Back
Нэмэлт|More
Яриа|Transcript
Баримт|Evidence
Өргөтгөл|Extension
Эх сурвалж|Source
Тусламж|Help
Мэдэгдэл|Statement
Мэдэгдэл оруулна уу.|Enter a statement.
Энэ төхөөрөмжид.|On this device.
Зарчим|Principles
Хөдөлгөөнт хүний 3D дүр|Animated 3D human
Үндсэн цэс|Main menu
Toil үндсэн цэс|Toil main navigation
Toil AI эхлэл|Toil AI home
Үндсэн цэс нээх|Open main menu
Цэс хаах|Close menu
Шууд сонсгол руу очих|Skip to listening workspace
Toil эхлэл|Toil home
Орон зай|Workspace
Сонсголууд|Sessions
Тохиргоо|Settings
Сонсож эхлэх|Start listening
Сонсож эхлэх ↗|Start listening ↗
ТАНЫ ХЯНАЛТАД.|ALWAYS IN YOUR CONTROL.
Үгэнд бүү зогс.|Beyond the words.
Цаадахыг нь хар.|Closer to the truth.
Яриаг сонсоно. Утгыг ойлгоно.|Listen to speech. Understand the context.
Баримтыг эх сурвалжтай нь нягтална.|Check the facts. Follow the sources.
Орон зайд нэвтрэх|Enter the workspace
Жишээ үзэх|Explore an example
Бичлэг оруулах|Upload recording
Моделийг шалгана уу|Check speech model
Үг → Утга → Нотолгоо|Words → Context → Evidence
Ярианаас эх сурвалж руу.|From spoken words to primary sources.
Шийдвэр нь үргэлж таных.|The judgment is always yours.
ДООШ ГҮЙЛГЭЖ ЭХЭЛ|SCROLL TO BEGIN
Дахин бүтээх|Reconstruct
Ярианы хөдөлгөөн|Speaking study
Бөөмсийг тарааж, дахин бүтээх|Scatter the particles and reconstruct the human
Дуугүй, процедур ярианы хөдөлгөөнийг долоон секунд үзүүлнэ|Preview seven seconds of procedural speaking motion without audio
Дүрийн хөдөлгөөний удирдлага|Avatar motion controls
Дүрийн хөдөлгөөнийг түр зогсоох|Pause avatar motion
Дүрийн хөдөлгөөнийг үргэлжлүүлэх|Resume avatar motion
Хөдөлгөөнт гэрлэн бөөмсөөс бүтсэн хүний дүр. Курсорыг дагаж, ярианы оролтод хариу үзүүлнэ.|An animated particle human that follows the pointer and responds to input speech.
Toil хэрхэн ажилладаг|How Toil works
Тасралтгүй ярианаас|From continuous speech
тодорхой баримт руу.|to traceable evidence.
Сонс|Listen
Ойлго|Understand
Нягтал|Verify
ЯРИАНААС НОТОЛГОО РУУ|FROM SPEECH TO EVIDENCE
Шинэ сонсгол|New session
Шууд орон зай|Live workspace
Хадгалсан сонсгол|Saved sessions
TOIL / МОНГОЛ|TOIL / MONGOLIA
Шалгах зарчим|Evidence principles
Таны орон зай|Your workspace
Локал хувилбар|Local edition
Шууд сонсгол|Live session
Аудио файлд хадгалахгүй|Audio is not saved to a file
СОНС. ОЙЛГО. ӨӨРӨӨ НЯГТАЛ.|LISTEN. UNDERSTAND. VERIFY FOR YOURSELF.
Ярианы цаадах|Behind the words,
баримт.|the facts.
Тасралтгүй яриа. Тодорхой утга. Шалгаж болох эх сурвалж.|Continuous speech. Clear context. Sources you can verify.
Экспорт|Export
JSON · Бүрэн мэдээлэл|JSON · Complete session
Текст · Ярианы мөр|Text · Transcript
Энэ төхөөрөмжид хадгалах|Save on this device
Эхлэхэд бэлэн|Ready when you are
Үзэж буй tab дээрээ Toil-ийг нээгээрэй.|Open Toil on the tab you are watching.
Видео ба аудио эх сурвалж|Video and audio source
Үзэж буй газраасаа сонс.|Listen where you already watch.
YouTube, парламент, мэдээний эфир.|YouTube, parliament, and live news.
Chrome-д холбох|Connect Chrome
СОНСОХ ОРЧИН|LISTENING ENVIRONMENT
Хүлээж байна|Standing by
[ ЯРИАГААС УТГА РУУ ]|[ FROM SPEECH TO CONTEXT ]
Сонсохоос эхэлнэ.|It starts with listening.
YouTube, tab, микрофон эсвэл бичлэг.|A browser tab, microphone, or recording.
ҮГ → УТГА → НОТОЛГОО|WORDS → CONTEXT → EVIDENCE
Эх сурвалж сонгоогүй|No source selected
Аудио эх сурвалж|Audio source
Браузерын tab|Browser tab
Микрофон|Microphone
Аудио / видео файл|Audio / video file
Ярианы хэл|Speech language
Автомат|Automatic
Монгол|Mongolian
Түр зогсоох|Pause
Сонсголыг дуусгах|End session
Энд сонсох бол тоглож буй tab-аа сонгоод|Select the tab playing audio and enable
-г асаана. Өргөтгөлтэй бол тухайн хуудаснаасаа шууд эхлүүлнэ.|. With the extension, start directly from that page.
Тоглож буй tab-аа сонгоод|Select the tab playing audio and enable
Микрофоны зөвшөөрөл хүснэ. Ойр орчны яриа сонсогдоно.|You will be asked for microphone access. Nearby speech will be captured.
Файлыг тоглуулж байх үед яриаг тасралтгүй хөрвүүлнэ. Файлыг серверт бүхлээр нь хадгалахгүй.|Speech is transcribed during playback. The complete file is not stored on the server.
Файл сонгох|Choose a file
ХОЛБОЛТЫН ТӨЛӨВ|CONNECTION STATUS
01 / Яриа → текст|01 / Speech → Text
02 / Монгол орчуулга|02 / Mongolian translation
03 / Баримт нягтлах|03 / Evidence verification
Тохиргоо шалгаж байна|Checking configuration
Тохиргоо шаардлагатай|Setup required
Түлхүүр тохируулсан|Server key configured
Сервертэй холбогдоогүй|Server not connected
Холболтын тохиргоо|Connection settings
Дүгнэлт бүрийн цаана|Behind every conclusion,
нээгддэг эх сурвалж.|a source you can open.
Яриа болон баримтын мөр|Transcript and evidence timeline
Ярианы харагдац|Transcript views
Ярианы мөр|Transcript
Баримт шалгалт|Fact checks
Мэдэгдэл оруулах|Check a statement
ЯРИА · МОНГОЛ ОРЧУУЛГА|TRANSCRIPT · MONGOLIAN TRANSLATION
Аудио хүлээж байна|Waiting for audio
Урьдчилан нягталсан жишээ. Шууд эфир биш.|A pre-checked example. This is not live audio.
02 — ЯРИАНЫ МӨР|02 — TRANSCRIPT
Яриаг дагаад,|Follow the conversation.
баримт нь тодорно.|See the evidence emerge.
Өгүүлбэр бүр өөрийн цагтай.|Every sentence has its own timestamp.
Орчуулга, нотолгоо нь яг доор нь.|Translation and evidence stay right below it.
Эх сурвалжаа сонго|Choose a source
Сонсголоо эхлүүл|Start a session
Өөрөө нягтал|Verify for yourself
Жишээгээр танилцах|Explore an example
Одоогоор шалгах мэдэгдэл алга.|No checkable statements yet.
Сүүлийн хэсэгт очих|Jump to the latest segment
Нотолгоонд тулгуурласан дүгнэлт|Conclusions grounded in evidence
Таны хяналтад.|In your control.
ҮГЭНД БҮҮ ЗОГС. ЦААДАХЫГ НЬ ХАР.|BEYOND THE WORDS. CLOSER TO THE TRUTH.
МОНГОЛ|MONGOLIA
ТАНЫ ТОХИРГОО|YOUR SETTINGS
Хаах|Close
Бүх зүйл холбоотой.|Everything, connected.
Түлхүүрүүд зөвхөн серверт хадгалагдана. Браузерт API түлхүүр оруулах шаардлагагүй.|Keys stay on the server. You do not need to enter an API key in the browser.
Холболтыг шалгаж байна…|Checking the connection…
Төслийн|In the project
файлд|file, configure
тохируулна.|.
Серверээ дахин эхлүүлээд холболтын төлөвийг шинэчилнэ.|Restart the server and refresh the connection status.
Видео ба ярианы зөрүү · секунд|Video / speech offset · seconds
Цаг нь аудио сонсож эхэлсэн мөчөөс тоологдоно. YouTube болон тусдаа tab-ийг автоматаар ижил цагт эхлүүлэх боломжгүй.|Time starts when audio capture begins. YouTube and separate tabs cannot be automatically synchronized.
Төлөв шинэчлэх|Refresh status
Боллоо|Done
МЭДЭГДЭЛ НЯГТЛАХ|VERIFY A STATEMENT
Ямар баримтыг шалгах вэ?|What would you like to verify?
Тодорхой тоо, огноо эсвэл шалгаж болох мэдэгдлээ оруулна уу.|Enter a specific number, date, or verifiable statement.
Шалгах мэдэгдэл|Statement to verify
Жишээ нь: Монгол Улс 1961 онд НҮБ-д элссэн.|For example: Mongolia joined the United Nations in 1961.
Болих|Cancel
Шалгах|Verify
БАРИМТ ШАЛГАХ ЗАРЧИМ|EVIDENCE PRINCIPLES
Үгнээс эх сурвалж руу.|From a claim to its sources.
Бид хүнийг бүхэлд нь үнэлэхгүй. Тухайн тодорхой мэдэгдлийг нээгддэг эх сурвалжтай тулгана.|We assess a specific statement against accessible sources. We do not judge a person as a whole.
REAL · Батлагдсан|REAL · Supported
FAKE · Худал|FAKE · Contradicted
Ихэнхдээ батлагдсан|Mostly supported
Төөрөгдүүлсэн|Mixed or misleading
Нотолгоо хүрэлцээгүй|Insufficient evidence
Найдвартай нотолгоо мэдэгдлийг дэмжсэн.|Reliable evidence supports the statement.
Найдвартай нотолгоо мэдэгдлийг няцаасан.|Reliable evidence contradicts the statement.
Чухал контекст дутуу, эсвэл хэсэгчлэн үнэн.|Important context is missing, or the statement is partly true.
Дүгнэлт гаргах хангалттай баримт олдоогүй.|There is not enough evidence to reach a conclusion.
Үзэл бодол, таамаг, хошигнолыг хүчээр үнэн эсвэл худал гэж шошголохгүй. Текст тодорхойгүй бол эх яриаг нягтлаарай.|Opinions, predictions, and jokes are not forced into true or false labels. Check the original speech when wording is unclear.
ЭНЭ ТӨХӨӨРӨМЖИД|ON THIS DEVICE
Хадгалсан сонсгол.|Saved sessions.
Зөвхөн таны хадгалах үйлдлээр энэ браузерт үлдэнэ.|Sessions remain in this browser only when you choose to save them.
Хадгалсан сонсгол алга.|No saved sessions yet.
Экспорт цэсээс энэ төхөөрөмжид хадгалж болно.|Use the Export menu to save a session on this device.
Яриа байгаа газарт.|Where the conversation happens.
Үзэж буй видеогоо үргэлжлүүл. Toil яриа, орчуулга, нотолгоог яг хажууд нь харуулна.|Keep watching your video. Toil puts the transcript, translation, and evidence alongside it.
Өргөтгөлөө нээ.|Open the extension.
Chrome-ийн Extensions хэсгийн Developer mode-ийг асааж, Load unpacked-аар төслийн|In Chrome Extensions, enable Developer mode. Select Load unpacked and choose the project’s
хавтсыг сонгоно.|folder.
Энэ төхөөрөмжтэй холбо.|Pair with this device.
Toil-ийн тохиргоонд доорх нэг удаагийн кодыг оруулна.|Enter the following one-time code in the Toil extension settings.
Код хуулах|Copy code
Видеогоо үз. Toil-ийг дар.|Watch your video. Open Toil.
YouTube эсвэл мэдээний tab дээр өргөтгөлөө дарж «Энэ tab-ийг сонсох»-ыг сонгоно. Зөвшөөрсөн сайтад видео илрэхэд самбар өөрөө гарч ирнэ.|On a YouTube or news tab, open the extension and choose “Listen to this tab”. On approved sites, the panel appears when a video is detected.
Холбоос хуулахгүй. Дууг сонсож эхлэхэд Chrome нэг удаагийн даралт шаарддаг. Live сонсголд серверийн API түлхүүр хэрэгтэй.|No link copying is needed. Chrome requires an explicit click to start audio capture. Live sessions require server-side API keys.
Код шинэчлэх|Refresh code
Ойлголоо|Got it
Холбох код:|Pairing code:
Төлөв шинэчлэх товчоор код авна уу.|Refresh the status to get a code.
Chrome өргөтгөл холбох|Pair the Chrome extension
Chrome-д|In Chrome, load
-ийг Load unpacked-аар нээгээд өргөтгөлийн тохиргоонд энэ кодыг оруулна.|using Load unpacked, then enter this code in the extension settings.
Өргөтгөлийн холболтуудыг салгах|Revoke extension pairings
Видео эсвэл эфирийн холбоос нээх|Open a video or broadcast link
Бичлэгийн холбоос|Video link
YouTube, парламент эсвэл мэдээний холбоос|YouTube, parliament, or news URL
Нээх|Open
Холбоос нээх|Open link
Жишээ|Example
[ УРЬДЧИЛАН НЯГТАЛСАН ЖИШЭЭ ]|[ A PRE-CHECKED EXAMPLE ]
Монгол Улс ба НҮБ.|Mongolia and the UN.
Нэг сэдэв. Дөрвөн мэдэгдэл. Эх сурвалжтай нь.|One topic. Four statements. The sources behind them.
Монгол Улс ба НҮБ · Жишээ|Mongolia and the UN · Example
Урьдчилан нягталсан мэдэгдлүүд. Аудио дамжуулахгүй.|Pre-checked statements. No audio is transmitted.
ЖИШЭЭ · МОНГОЛ ЯРИА|EXAMPLE · MONGOLIAN SPEECH
Жишээ сонсгол|Example session
Холбож байна|Connecting
Сонсож байна|Listening
Яриа хүлээж байна|Waiting for speech
Сүүлийн яриаг хүлээж байна|Waiting for the final segment
Түр зогссон|Paused
Сонсгол дууссан|Session ended
Анхаарах зүйл байна|Attention needed
Дууссан|Ended
Яриаг тасралтгүй хөрвүүлж байна.|Transcribing the conversation.
Сонсгол зогссон. Ярианы мөр хадгалагдлаа.|Listening stopped. The transcript is retained.
Аудио орж байна|Audio received
Дуу хүлээж байна|Waiting for sound
Үргэлжлүүлэх|Resume
Дахин тоглуулахад сонсгол үргэлжилнэ.|Resume to continue the same session.
Ярианы мөр болон дууссан шалгалтууд хадгалагдлаа.|The transcript and completed checks are retained.
Шинэ сонсгол бэлэн.|Your new session is ready.
Энэ төхөөрөмжид хадгаллаа.|Saved on this device.
Хадгалсан сонсголыг нээлээ.|Saved session opened.
Сонсгол устгах|Delete session
Браузерын хадгалах зай хүрэлцэхгүй байна. Экспорт хийж болно.|Browser storage is full. You can export the session instead.
Сервертэй холбогдоод кодоо шинэчилнэ үү.|Connect to the server and refresh the pairing code.
Холбох кодыг хууллаа.|Pairing code copied.
Кодыг сонголоо. Ctrl+C дарж хуулна уу.|Code selected. Press Ctrl+C to copy it.
Өргөтгөлийн холболтуудыг салгалаа.|Extension pairings revoked.
Gemini / Chimege түлхүүр тохируулаагүй. Жишээ сонсголыг түлхүүргүйгээр үзэж болно.|Gemini / Chimege keys are not configured. You can explore the example without a key.
Локал сервертэй холбогдсонгүй. Серверээ дахин эхлүүлнэ үү.|Could not connect to the local server. Please restart it.
Холболт амжилтгүй.|Connection failed.
Яригч|Speaker
Яригч сонгох|Choose speaker
Яригчийн нэр|Speaker name
Дүгнэлт шүүх|Filter verdicts
Албан байгууллагын домэйн|Official institution domain
Дам эх сурвалж|Secondary source
Ангилаагүй домэйн|Unclassified domain
Дэмжсэн|Supports
Зөрчилдсөн|Contradicts
Контекст|Context
Тодорхойгүй|Unclear
Огноо тодорхойгүй|Publication date unknown
Хураангуй · шууд эшлэл биш|Summary · not a direct quotation
Яриаг бичиж байна. Баримт шалгах холболтыг тохируулна уу.|Transcribing speech. Set up evidence search to check claims.
Бүгд|All
Зөрчилтэй|Flagged
Дэмжигдсэн|Supported
Энэ шүүлтэд мэдэгдэл алга.|No claims match this filter.
АВТО|AUTO
Хөрвүүлж байна…|Transcribing…
МОНГОЛ ОРЧУУЛГА|MONGOLIAN TRANSLATION
ШАЛГАСАН МЭДЭГДЭЛ|CHECKED STATEMENT
Дэлгэрэнгүй|Details
Дахин шалгах|Retry verification
Эх сурвалжаар нягталж байна|Checking against sources
Баримтат мэдэгдэл биш|Not a factual statement
Өмнөх ижил мэдэгдэлтэй давхардсан.|This statement has already been checked.
Шалгалтыг зогсоосон|Verification cancelled
Ярианы шинэ хэсэг нэмэгдлээ.|A new transcript segment was added.
Видеоны энэ мөчид очих|Go to this moment
Бөмбөлгийн харагдац|Particle field view
Чирж эргүүл|Drag to orbit
Автомат эргэлтийг түр зогсоох|Pause automatic orbit
Автомат эргэлтийг үргэлжлүүлэх|Resume automatic orbit
Автомат эргэлт|Automatic orbit
Бөмбөлгийг анхны байрлалд буцаах|Reset particle field view
Анхны байрлал|Reset view
Бөмбөлгийг чөлөөтэй зөөх|Move the particle field freely
Чөлөөтэй зөөх|Free movement
Бөмбөлгийг байранд нь буцаах|Return the particle field to its stage
Буцах|Return
Чирж зөө · Alt + чирж эргүүл|Drag to move · Alt + drag to orbit
Гурван хэмжээст ярианы бөмбөлөг. Чирж эсвэл сумтай товчоор эргүүлнэ. Home — анхны байрлал. Space — эргэлтийг түр зогсооно.|Three-dimensional speech particle field. Drag or use arrow keys to orbit. Home resets the view. Space pauses orbit.
Жишээ горим · урьдчилан нягталсан сан. Бусад мэдэгдэлд нотолгоо хүрэлцээгүй гэж харуулна.|Example mode · A pre-checked collection. Other statements return insufficient evidence.
Шууд горим · эх сурвалжийн бодит хайлт. Gemini холболт шаардлагатай.|Live mode · Actual source research. A Gemini connection is required.
Холболт ба тохиргоо|Connection and settings
Холбоос хуулж оруулахгүй.|No link copying required.
Энэ хуудсын дууг сонсож, яриаг нь нягтална.|Listen to this page and verify the conversation.
Сонсох горим|Listening mode
Уншиж байна…|Loading…
Дуусгах|Finish
Өмнөхийг дуусгах|Finish previous
Автомат самбар|Auto panel
Дуу автоматаар авахгүй.|No automatic audio capture.
Дуу зөвхөн зөвшөөрлөөр.|Audio only with consent.
Видео эсвэл эфир нээнэ үү.|Open a video or stream.
Видео хүлээж байна.|Waiting for video.
Бодит яриаг сонсох|Listen to live speech
Серверийн холболт шаардлагатай|A server connection is required
Эхлээд жишээгээр үзэх|Explore an example first
Аудио авахгүй · бэлэн жишээ|No audio capture · pre-checked example
Энэ tab-ийг сонсох ↗|Listen to this tab ↗
Жишээг энэ tab дээр үзэх ↗|Show an example on this tab ↗
Сонсголыг дуусгах|Finish listening
Хуудас солигдсон тул сонсохыг зогсоолоо.|Listening stopped because the page changed.
Өмнөх tab-ийн сонсголыг дуусгах|Finish listening to the previous tab
Сүүлийн яриаг боловсруулж байна.|Processing the final audio.
Сонсох хугацаа дууслаа. Сүүлийн дүгнэлтүүд бэлэн байна.|The listening limit was reached. Final results are ready.
Хугацаа дууссан|Time limit reached
Сонсох хугацаа дууслаа. Сүүлийн ярианы текстийг хүлээж байна.|The listening limit was reached. Waiting for the final transcript.
Өмнөх ярианы мөр хадгалагдлаа.|The transcript remains available.
Сүүлийн ярианы бичвэр хугацаандаа ирсэнгүй. Өмнөх ярианы мөр хадгалагдлаа.|The final transcript did not arrive in time. Earlier lines remain available.
Сүүлийн ярианы бичвэр хугацаандаа ирсэнгүй.|The final transcript did not arrive in time.
Шалгалтын хариу хугацаандаа ирсэнгүй.|The fact check did not finish in time.
Энэ сайтад самбар өөрөө нээгдэх|Open the panel automatically on this site
Видео илрэхэд л харагдана. Автоматаар дуу авахгүй.|Appears when a video is detected. Audio is never captured automatically.
Одоогийн хуудсыг шалгаж байна…|Checking the current page…
Дуу зөвхөн таны зөвшөөрсөн товшилтоор.|Audio starts only with your explicit click.
Эх сурвалжаа өөрөө нягтлаарай.|Check the sources for yourself.
Хуудсыг таньж байна…|Identifying the page…
ОДООГИЙН TAB|CURRENT TAB
МЭДЭЭНИЙ ХУУДАС|NEWS PAGE
УИХ · ШУУД ХУУДАС|PARLIAMENT · LIVE PAGE
ВИДЕО / АУДИО ИЛЭРЛЭЭ|VIDEO / AUDIO DETECTED
ЭНД АЖИЛЛАХГҮЙ|UNSUPPORTED PAGE
Chrome-ийн дотоод хуудас|Internal Chrome page
Одоогийн хуудас|Current page
YouTube, мэдээ эсвэл парламентын видео хуудсаа нээгээд Toil-ийг дахин дарна уу. Chrome-ийн дотоод болон Web Store хуудсанд ажиллахгүй.|Open a YouTube, news, or parliament video page and open Toil again. Internal Chrome pages and the Web Store are not supported.
Видео хараахан илрээгүй. Энэ tab-д видео эсвэл шууд дамжуулалтаа тоглуулж болно.|No video detected yet. Play a video or live broadcast in this tab.
Одоогийн tab-ийг шалгаж чадсангүй.|Could not inspect the current tab.
Локал серверийн хандалтыг зөвшөөрөөгүй байна. Холболтын тохиргоог нээнэ үү.|Local server access was not granted. Open connection settings.
Энэ tab-ийг холбож байна…|Connecting to this tab…
Сонсгол эхлүүлж чадсангүй.|Could not start listening.
Энэ сайтад видео илэрвэл самбар өөрөө нээгдэнэ. Дуу зөвхөн таны «Сонсох» товшилтоор дамжина.|The panel will open when a video is detected here. Audio begins only when you click Listen.
Энэ сайт дээр автомат самбарыг унтраалаа.|Automatic panel disabled on this site.
Автомат тохиргоог хадгалж чадсангүй.|Could not save automatic panel settings.
БАРИМТЫН ТУСГАЛ|THE EVIDENCE LENS
ТОЛЬ|TOIL
ӨӨРИЙН ХЭМНЭЛЭЭР|AT YOUR OWN PACE
Толь, таны|Toil, with
тохиргоогоор.|your preferences.
Сонсох хэл, шалгах хугацаа, унших хэмжээгээ сонгоорой.|Choose speech language, evidence cutoff, and reading size.
Самбар хэзээ нээгдэх вэ?|When should the panel open?
Сонгосон сайтуудад видео илрэхэд самбар өөрөө нээгдэх|Open the panel when video is detected on selected sites
Анхнаасаа унтраалттай. Энэ нь дуу автоматаар авах зөвшөөрөл биш. Дуу зөвхөн toolbar дахь Toil цэсний «Энэ tab-ийг сонсох» товшилтоор дамжина.|Off by default. This does not authorize automatic audio capture. Audio starts only when you click Listen to this tab in the Toil toolbar menu.
Өөр мэдээний сайтыг тухайн хуудсын Toil цэснээс нэмж болно. Бүтэн холбоос, үзсэн хуудсын түүх хадгалахгүй; зөвхөн сонгосон сайтын хаяг хадгална.|Add other news sites from the Toil menu on that page. Only selected site patterns are saved; full URLs and browsing history are not stored.
Автомат самбарын тохиргоог хадгалах ↗|Save automatic panel settings ↗
Холболт|Connection
Серверийн хаяг|Server address
HTTPS хаяг ашиглана. Компьютер дээрх туршилтад localhost зөвшөөрнө.|Use HTTPS. Localhost is allowed for local development.
Сессийн нэвтрэх токен|Session access token
· шаардлагатай бол|· if required
Богино хугацааны серверийн токен|Short-lived server token
Үйлчилгээ үзүүлэгчийн API түлхүүр энд оруулахгүй. Токен зөвхөн браузерын энэ сессэд хадгалагдана. Хоосон үлдээвэл одоогийн токен хэвээр.|Do not enter a provider API key here. The token is held only for this browser session. Leave blank to keep the current token.
Студийн 6 оронтой холбох код|Six-digit studio pairing code
Локал сервертэй холбох ↗|Pair with the local server ↗
START-TOL студийн «Холболт» хэсгээс код авна. API түлхүүр энд оруулахгүй.|Get a code from Connection in the START-TOL studio. Do not enter an API key here.
Сонсох ба тунгаах|Listen and reflect
Эхлэх горим|Starting mode
Шууд сонсох|Live listening
Туршилтын жишээ|Example session
Баримтын хугацааны хязгаар|Evidence cutoff date
Шинэ сонсголд үйлчилнэ. Хязгаар хэрэггүй бол хоосон үлдээнэ үү.|Applies to new sessions. Leave blank for checks without a date limit.
· сонголтоор|· optional
Өмнөх үеийн мэдэгдлийг шалгахдаа тухайн өдрийг сонгоно. Хоосон бол одоогийн баримтаар шалгана.|Choose a date to assess a historical statement. Leave blank to use current evidence.
Бичвэрийн хэмжээ|Text size
Энгийн|Standard
Том|Large
Хадгалах|Save
Таны мэдэлд|In your control
Сонгосон цонхны дуу серверээр дамжин яриа таних үйлчилгээнд очно. Бичвэрийг баримт шалгахад ашиглана. Түүхий дууг энэ өргөтгөл файл болгон хадгалахгүй.|Audio from the selected tab passes through the server to the speech service. Text is used for fact checks. This extension does not save raw audio as a file.
Сонсголыг зогсоох, сессийн бичвэр ба токеныг устгах боломжтой. Сервер болон үйлчилгээ үзүүлэгчийн хадгалалтын бодлого тусдаа үйлчилнэ.|You can stop listening and remove session text and tokens. Server and provider retention policies apply separately.
Энэ сессийн мэдээллийг устгах ↗|Remove this session’s data ↗
Дүгнэлт бол шүүлт биш. Эх сурвалжаа нягтал.|A conclusion is not a judgment. Check the sources.
Холболт ба токен зөвхөн энэ сессэд; автомат самбарын сонголт энэ төхөөрөмжид хадгалагдана.|Connection and tokens last only for this session; automatic panel preferences are stored on this device.
Автомат самбарыг унтраалаа. Toolbar-аас гараар нээж болно.|Automatic panel disabled. You can still open it from the toolbar.
Самбар гарч ирэх сайтаа сонгоно уу. Бусад сайтыг тухайн tab-ийн Toil цэснээс нэмж болно.|Choose sites where the panel may appear. Add other sites from the Toil menu on their tab.
Сонгосон сайтуудын хандалтыг зөвшөөрөөгүй тул автомат самбарыг асаасангүй.|Automatic panel was not enabled because selected-site access was not granted.
Хадгаллаа. Сонгосон сайтад видео илрэхэд самбар нээгдэнэ. Дуу авахын тулд toolbar дахь Toil-ийг дарна.|Saved. The panel opens when video is detected on selected sites. Click Toil in the toolbar to start audio.
Энэ сессэд токен тохируулсан.|A token is configured for this session.
Токен тохируулаагүй.|No token configured.
Серверийн хандалтыг зөвшөөрөөгүй.|Server access was not granted.
Серверт хандах эрх олгоогүй тул тохиргоог хадгалсангүй.|Settings were not saved because server access was not granted.
Сервер солигдсон тул өмнөх токеныг устгалаа.|The previous token was removed because the server changed.
API түлхүүрийг браузерт хадгалахгүй. Серверээс олгосон богино хугацааны токен ашиглана уу.|Do not store an API key in the browser. Use a short-lived token issued by your server.
Хадгаллаа. Сонсголыг дахин эхлүүлэхэд шинэ тохиргоо үйлчилнэ.|Saved. New preferences apply when you restart listening.
Холбох код зөвхөн энэ компьютерийн localhost серверт үйлчилнэ.|Pairing codes work only with the localhost server on this computer.
Студийн 6 оронтой кодыг оруулна уу.|Enter the six-digit studio code.
Локал сервертэй холбогдлоо.|Paired with the local server.
Холбож чадсангүй. Сервер болон кодыг шалгана уу.|Pairing failed. Check the server and code.
Токеныг устгалаа.|Token removed.
Сонсголыг зогсоож, энэ сессийн бичвэр ба токеныг устгалаа.|Listening stopped. Session text and the token were removed.
Устгах боломжгүй байна.|Could not remove the data.
Бэлэн. Мэдээний tab дээр toolbar-аас «Шууд» эхлүүлнэ үү.|Ready. Start Live from the toolbar on a news tab.
Автомат самбарт энэ сайтын хандалтыг зөвшөөрөх хэрэгтэй.|Site access is required for the automatic panel.
`
    .trim()
    .split('\n')
    .map((line) => {
      const i = line.indexOf('|');
      return [line.slice(0, i), line.slice(i + 1)] as [string, string];
    }),
);

function translate(source: string): string {
  return (
    messages.get(source) ??
    source
      .replace(/^(\d+) хэсэг · (\d+) мэдэгдэл$/, '$1 segments · $2 statements')
      .replace(/^1 эх сурвалж$/, '1 source')
      .replace(/^(\d+) эх сурвалж$/, '$1 sources')
      .replace(/ · Жишээ/g, ' · Example')
      .replace(/(\d+) хэсэг/g, '$1 segments')
      .replace(
        /^(.*) хүртэл хүчинтэй\. Код нэг удаа ашиглагдана\.$/,
        'Valid until $1. This code can be used once.',
      )
      .replace(
        /^Серверийн түлхүүр тохируулсан · Аудио: (.*)\. Түлхүүрийн эрх, үлдэгдэл болон хэлний чанарыг бодит сонсгол эхлүүлж шалгана\.$/,
        'Server key configured · Audio: $1. Start a real session to verify key access, credits, and language quality.',
      )
      .replace(/^Шалгасан: /, 'Checked: ')
      .replace(/ сек/g, ' sec')
  );
}

export function mountInterfaceLanguage(options: { extension?: 'popup' | 'options' } = {}) {
  const controls = document.createElement('div');
  controls.className = 'interface-language';
  controls.setAttribute('role', 'group');
  controls.setAttribute('aria-label', 'Interface language / Интерфейсийн хэл');
  controls.dataset.noI18n = 'true';
  controls.innerHTML =
    '<button type="button" data-locale="mn" aria-label="Монгол интерфейс" lang="mn">MN</button><span>/</span><button type="button" data-locale="en" aria-label="English interface" lang="en">EN</button>';
  const anchor = document.querySelector('.nav-enter');
  if (anchor) anchor.before(controls);
  else document.querySelector('header')?.append(controls);
  let language: InterfaceLanguage = 'mn';
  try {
    if (localStorage.getItem('toil-interface-language') === 'en') language = 'en';
  } catch {}
  const texts = new WeakMap<Text, { original: string; rendered: string }>();
  const attributes = new WeakMap<Element, Map<string, { original: string; rendered: string }>>();
  const excluded =
    'script,style,code,textarea,input,#page-title,#page-site,.original-text,.verdict-reason,.segment-translation p,.evidence-expanded p,.evidence-source strong,.evidence-source>span>span,.source-excerpt,.saved-row strong,.grounding-content,[data-no-i18n]';
  function text(node: Text) {
    if (node.parentElement?.closest(excluded) || !node.data.trim()) return;
    const prev = texts.get(node);
    const original = prev && node.data === prev.rendered ? prev.original : node.data;
    const key = original.trim().replace(/\s+/g, ' ');
    const rendered =
      language === 'en' ? original.replace(original.trim(), translate(key)) : original;
    texts.set(node, { original, rendered });
    if (node.data !== rendered) node.data = rendered;
  }
  function attrs(el: Element) {
    if (el.closest('[data-no-i18n],script,style')) return;
    let saved = attributes.get(el);
    if (!saved) {
      saved = new Map();
      attributes.set(el, saved);
    }
    for (const name of ['aria-label', 'title', 'placeholder']) {
      const value = el.getAttribute(name);
      if (value === null) continue;
      const previous = saved.get(name);
      const original = previous && value === previous.rendered ? previous.original : value;
      const rendered = language === 'en' ? translate(original) : original;
      saved.set(name, { original, rendered });
      if (value !== rendered) el.setAttribute(name, rendered);
    }
  }
  function walk(root: Node) {
    if (root.nodeType === Node.TEXT_NODE) {
      text(root as Text);
      return;
    }
    if (root instanceof Element) attrs(root);
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    while (walker.nextNode()) {
      const n = walker.currentNode;
      if (n.nodeType === Node.TEXT_NODE) text(n as Text);
      else attrs(n as Element);
    }
  }
  const observer = new MutationObserver((records) => {
    observer.disconnect();
    for (const record of records) {
      if (record.type === 'characterData') text(record.target as Text);
      else if (record.type === 'attributes') attrs(record.target as Element);
      else record.addedNodes.forEach(walk);
    }
    observe();
  });
  function observe() {
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['aria-label', 'title', 'placeholder'],
    });
  }
  function apply(next: InterfaceLanguage) {
    observer.disconnect();
    language = next;
    document.documentElement.lang = next;
    document.documentElement.dataset.interfaceLanguage = next;
    document.title = options.extension
      ? options.extension === 'options'
        ? next === 'en'
          ? 'Toil · Settings'
          : 'Toil · Тохиргоо'
        : next === 'en'
          ? 'Toil · Current tab'
          : 'Toil · Одоогийн tab'
      : next === 'en'
        ? 'Toil — Listen. Verify.'
        : 'Toil — Сонс. Нягтал.';
    controls
      .querySelectorAll<HTMLButtonElement>('button')
      .forEach((button) =>
        button.setAttribute('aria-pressed', String(button.dataset.locale === next)),
      );
    const pill = document.querySelector('.language-pill');
    if (pill) pill.textContent = next.toUpperCase();
    walk(document.body);
    observe();
    try {
      localStorage.setItem('toil-interface-language', next);
    } catch {}
  }
  controls
    .querySelectorAll<HTMLButtonElement>('button')
    .forEach((button) =>
      button.addEventListener('click', () => apply(button.dataset.locale as InterfaceLanguage)),
    );
  apply(language);
  return {
    destroy() {
      observer.disconnect();
    },
    set: apply,
  };
}
