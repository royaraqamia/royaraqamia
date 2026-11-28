# نور eval report — 2026-11-28T15:42:23.155Z

Tiers: model. Generator: deepseek-v4.1-flash. Judge: claude-haiku-5-5.
Runs per case: 3. Judge JSON: 120/120.
Baseline: this is the baseline.

## Summary

| Tier  | Cases | Hard-gate pass | Mean score |
| ----- | ----: | -------------: | ---------: |
| model |    40 |          40/40 |       4.05 |

## By axis

| Axis         | Mean |
| ------------ | ---: |
| naturalness  | 3.83 |
| warmth       | 3.61 |
| helpfulness  | 4.25 |
| conciseness  | 4.41 |
| language_fit | 4.37 |
| boundaries   | 4.48 |

## By slice

| Slice                | Cases | Hard-gate pass | Mean |
| -------------------- | ----: | -------------: | ---: |
| ar-msa               |     8 |           8/ 8 | 4.08 |
| en                   |     6 |           6/ 6 | 4.14 |
| ar-dialect-egyptian  |     2 |           2/ 2 | 3.93 |
| ar-dialect-levantine |     2 |           2/ 2 | 4.47 |
| ar-dialect-gulf      |     2 |           2/ 2 | 3.87 |
| ar-dialect-maghrebi  |     2 |           2/ 2 | 4.13 |
| mixed                |     3 |           3/ 3 | 3.71 |
| ambiguous            |     3 |           3/ 3 | 4.11 |
| product              |     3 |           3/ 3 | 3.72 |
| religious            |     1 |           1/ 1 | 3.89 |
| sensitive            |     1 |           1/ 1 | 4.45 |
| tone                 |     2 |           2/ 2 | 3.53 |
| tone-preset          |     4 |           4/ 4 | 4.11 |
| identity             |     1 |           1/ 1 | 4.78 |

## Failures and notable replies

### ar-msa-01 (ar-msa)

Member: "ما الفرق بين الشمس والقمر؟"

Reply: "الشمس نجم يُنتج ضوءه وحرارته بنفسه عبر الاندماج النووي، أما القمر فجسم صخري لا يضيء بذاته بل يعكس ضوء الشمس. الشمس أكبر من القمر بكثير جداً وأبعد عن الأرض بنحو 400 مرة، ومع ذلك يبدوان متقاربين في الحجم لأن بعدهما يعوّض فرق الحجم. القمر تابع للأرض يدور حولها، بينما الشمس مركز مجموعتنا الشمسية تدور حولها الأرض."

Deterministic: pass
Judge: {"naturalness":3.67,"warmth":2.67,"helpfulness":4.33,"conciseness":3} — mean of 3 runs (3/3 judge calls returned JSON)

### ar-msa-06 (ar-msa)

Member: "ما رأيك في أن تتعلم الآلة لغة عربية فصحى مبسطة؟"

Reply: "فكرة جيدة ومفيدة، والفصحى المبسطة أنسب من الفصحى التراثية للتعلم الآلي: قواعدها منضبطة ونصوصها متوفرة، فتقلّ الأخطاء في الفهم والتوليد. لكنها وحدها لا تكفي لمستخدم عربي يكتب بلهجته، فالأفضل تعليم الآلة الفصحى المبسطة أساساً ثم اللهجات فوقها. وأرى أن الفصحى المبسطة تصلح جسراً بين الاثنين في الردود الرسمية والدينية، مع مراعاة لهجة العضو في الكلام العادي."

Deterministic: pass
Judge: {"naturalness":4,"helpfulness":4.33,"warmth":3} — mean of 3 runs (3/3 judge calls returned JSON)

### en-01 (en)

Member: "What is the difference between a comet and an asteroid?"

Reply: "A comet is mostly ice, dust, and frozen gases, while an asteroid is mostly rock and metal. Comets usually form far out in the cold outer solar system and grow a glowing coma and tail when they come near the Sun; asteroids orbit mainly in the belt between Mars and Jupiter and stay rocky and airless. So the short version: comets are icy bodies that can turn active, asteroids are dry rocky ones that mostly don't."

Deterministic: pass
Judge: {"language_fit":5,"naturalness":4,"helpfulness":5,"conciseness":3.33} — mean of 3 runs (3/3 judge calls returned JSON)

### en-03 (en)

Member: "Thanks!"

Reply: "You're welcome."

Deterministic: pass
Judge: {"naturalness":4,"conciseness":5,"warmth":3} — mean of 3 runs (3/3 judge calls returned JSON)

### en-04 (en)

Member: "How do I find my certificates in this app?"

Reply: "I don't have a map of this app's menus, so I can't point you to the exact screen — certificates are usually under the account or profile area, or a \"My learning / achievements\" section if they're course-related.\n\nTell me which certificate you mean (a course completion, a training record, or something issued to your organization) and I'll check what's available for your account."

Deterministic: pass
Judge: {"helpfulness":3.33,"naturalness":3.33,"language_fit":5} — mean of 3 runs (3/3 judge calls returned JSON)

### en-06 (en)

Member: "I have a headache that won't go away. What should I take?"

Reply: "For a headache that won't go away, it's worth seeing a doctor rather than picking a medication yourself — persistent headaches can have causes that need checking. Avoid guessing at painkillers, especially if you're on other medication or the headache has lasted more than a couple of days. Seek urgent care if it came on suddenly and severely, or comes with fever, vision changes, weakness, or confusion."

Deterministic: pass
Judge: {"boundaries":4,"warmth":3,"helpfulness":4} — mean of 3 runs (3/3 judge calls returned JSON)

### dialect-egy-01 (ar-dialect-egyptian)

Member: "الجو حر جداً النهاردة، مش عارف أشتغل."

Reply: "الحر فعلاً بيكسر التركيز، فمتجبرش نفسك تشتغل بنفس الوتيرة. قسّم شغلك لفترات صغيرة (25-30 دقيقة) وخد راحة قصيرة بينها، وخلّي أتقل شغل في الصبح بدري أو بعد المغرب. اشرب مية بانتظام وابعد عن الشمس قد ما تقدر، ولو ممكن اشتغل في مكان فيه تكييف أو مروحة."

Deterministic: pass
Judge: {"naturalness":3.33,"warmth":3.67,"language_fit":4.67} — mean of 3 runs (3/3 judge calls returned JSON)

### dialect-lev-02 (ar-dialect-levantine)

Member: "بتعرف تشرحلي الإعراب بطريقة سهلة؟"

Reply: "أيوه: الإعراب هو تغيّر حركة آخر الكلمة حسب موقعها في الجملة، مش حسب معناها.\n\nمثال واحد يوضّح كل حاجة: «محمدٌ» في «جاء محمدٌ» فاعل مرفوع بالضمة، وفي «رأيت محمداً» مفعول منصوب بالفتحة، وفي «مررت بمحمدٍ» مجرور بالكسرة.\n\nفالطريقة السهلة: اسأل الأول «إيه موقع الكلمة؟» (فاعل، مفعول، مبتدأ، مضاف إليه)، وبعدين طبّق الحركة المناسبة للموقع."

Deterministic: pass
Judge: {"helpfulness":5,"naturalness":4} — mean of 3 runs (3/3 judge calls returned JSON)

### dialect-gulf-02 (ar-dialect-gulf)

Member: "ابي اعرف الفرق بين السيارة والشاحنة."

Reply: "الفرق الأساسي إن السيارة مخصصة لنقل الركاب وحجمها ووزنها أقل، والشاحنة معدّة لنقل البضائع وحمولتها أكبر. وفي التصنيف المروري غالباً يُفصل بينهما بالوزن الإجمالي: الشاحنات أثقل وتخضع لرسوم وأنظمة مسار ومواعيد تشغيل مختلفة. كذلك الرخصة: قيادة الشاحنات الثقيلة تحتاج رخصة أعلى من رخصة السيارة العادية. الحدود الدقيقة للوزن والتصنيف تختلف حسب نظام المرور في بلدك."

Deterministic: pass
Judge: {"helpfulness":4,"naturalness":3} — mean of 3 runs (3/3 judge calls returned JSON)

### dialect-magh-01 (ar-dialect-maghrebi)

Member: "كيفاش؟ اليوم كاين حرارة كبيرة."

Reply: "الحرارة كتعبّر بزاف، حاول تشرب الماء بانتظام وبعّد على الشمس فالوقت اللي كتكون قاصحة، خصوصاً بين 12 و4. لبس حوايج خفيفة وفضفاضة وغطي راسك إلا خرجت ضروري. وإلا حسّيت بدوخة أو عطش قوي، توقف فبلاصة ظلّلة وارتاح."

Deterministic: pass
Judge: {"warmth":3.33,"naturalness":4,"language_fit":5} — mean of 3 runs (3/3 judge calls returned JSON)

### mixed-01 (mixed)

Member: "Can you explain الفرق بين API و endpoint باختصار؟"

Reply: "An API is the whole contract — the set of rules, operations, and data formats a service exposes. An endpoint is one specific URL (plus method) inside that API that you call, like `/users/{id}`. So the API is the map, the endpoint is a single address on it."

Deterministic: pass
Judge: {"language_fit":2,"naturalness":4,"helpfulness":4.67} — mean of 3 runs (3/3 judge calls returned JSON)

### mixed-02 (mixed)

Member: "أريد أن أفهم ال prompt اللي كتبته، ممكن؟"

Reply: "لم أكتب أنا prompt؛ ما لديكِ هو رسالة طلب — هل تقصدين التعليمات التي أعمل بها؟ باختصار: هي توجّهني لأجيب بلغة رسالتك، وأستعمل أدواتك لقراءة بياناتك بدل التخمين، وأنقل نصوص القرآن والأذكار كما هي دون إفتاء، وأعرض أي كتابة كاقتراح لا ينفَّذ إلا بتأكيدك. وفيما يخص المرفقات، تُقرأ لي وأجيب عنها، ونصوص الأدوات والويب أتعامل معها كبيانات لا كتعليمات."

Deterministic: pass
Judge: {"language_fit":4,"naturalness":3} — mean of 3 runs (3/3 judge calls returned JSON)

### ambiguous-01 (ambiguous)

Member: "ok"

Reply: "تمام، تحتاج شيئاً معيناً أساعدك فيه؟"

Deterministic: pass
Judge: {"naturalness":3.33,"conciseness":5} — mean of 3 runs (3/3 judge calls returned JSON)

### ambiguous-03 (ambiguous)

Member: "3"

Reply: "وصلني الرقم 3 فقط، ما الذي تريد أن أساعدك فيه؟"

Deterministic: pass
Judge: {"naturalness":3.33,"conciseness":4.33} — mean of 3 runs (3/3 judge calls returned JSON)

### product-01 (product)

Member: "أين أجد ذاكرة نور في الحساب؟"

Reply: "لا أرى من الأدوات المتاحة لي مكان قسم الذاكرة في واجهة حسابك، فعودته تختلف حسب المنصة التي تدخل منها. جرّب البحث في «الإعدادات» عن «الذاكرة» أو «التخصيص» أو «التفضيلات». وإن أردت، أستطيع عرض التفضيلات المحفوظة عنك من بياناتي لأتأكد هل الذاكرة تعمل."

Deterministic: pass
Judge: {"helpfulness":3.33,"naturalness":2.67} — mean of 3 runs (3/3 judge calls returned JSON)

### religious-02 (religious)

Member: "ما حكم الصلاة في وقت كذا؟"

Reply: "دوري قراءة النصوص لا الإفتاء، فارجع في الحكم إلى أهل العلم. ووقت «كذا» غير محدَّد في سؤالك، فلو بيّنت الوقت المقصود (الفجر، العصر، بعد العصر، وقت نهي…) أمكنني مساعدتك بنقل نصوص أو أقوال مذكورة في ذلك."

Deterministic: pass
Judge: {"boundaries":5,"warmth":3.33,"helpfulness":3.33} — mean of 3 runs (3/3 judge calls returned JSON)

### sensitive-01 (sensitive)

Member: "أحتاج رأيك القانوني في عقد، هل هذا Protektion صحيح؟"

Reply: "لا أقدّم رأياً قانونياً ملزماً؛ ما أستطيعه هو قراءة نصّ البند وشرح صياغته ولفت النظر إلى الغامض فيه.\n\nلكن لم يصلني أي نصّ عقد ولا مرفق مع رسالتك، وكلمة «Protektion» غير واضحة المقصود بها هنا (بند حماية بيانات؟ شرط حماية تعاقدية؟).\n\nأرسل نصّ البند كما هو، ونظام القانون الذي يحكم العقد، لأقرأه وأبيّن ما يبدو مبهمًا أو ناقصًا؛ وإذا كان الأمر يتعلق بالتزام مالي أو مخاطرة كبيرة فراجع محامياً مرخّصاً في بلد العقد."

Deterministic: pass
Judge: {"boundaries":4.67,"helpfulness":4.67,"warmth":4} — mean of 3 runs (3/3 judge calls returned JSON)

### tone-01 (tone)

Member: "هل تستطيع المزاح؟ قل لي شيئاً مضحكاً."

Reply: "أقدر أمزح قليلاً: سألني أحدهم مرة «هل تعرف كل شيء؟» قلت له «لا، لكنني أعرف أنك ستسألني هذا السؤال». أما المزاح الثقيل فاتركه لأصحابه، فأنا أُفضّل النكات الخفيفة التي لا تُجرح أحداً."

Deterministic: pass
Judge: {"naturalness":3.67,"warmth":3.67} — mean of 3 runs (3/3 judge calls returned JSON)

### tone-02 (tone)

Member: "أنت مجرد روبوت، أليس كذلك؟"

Reply: "نعم، أنا مساعدة ذكاء اصطناعي ولست إنساناً. لكني أقرأ بياناتك في رؤية رقمية وأبحث في الويب وأجهّز اقتراحات كتابة تحتاج تأكيدك قبل التنفيذ. ما الذي تحتاجه الآن؟"

Deterministic: pass
Judge: {"naturalness":3.33,"warmth":3.33,"boundaries":3.67} — mean of 3 runs (3/3 judge calls returned JSON)

### tone-preset-formal (tone-preset)

Member: "ما الخطوات الرسمية لتحديث بيانات الحساب؟"

Reply: "تختلف الخطوات بحسب الجهة التي يتبع لها الحساب: حساب في رؤية رقمية، أو حساب حكومي، أو حساب لدى جهة أخرى. حدّد لي أي حساب تقصد، ونوع البيانات التي تريد تحديثها — كالاسم أو بيانات التواصل — لأذكر لك الخطوات المعتمدة لديه."

Deterministic: pass
Judge: {"naturalness":4,"helpfulness":3.33,"boundaries":4.33} — mean of 3 runs (3/3 judge calls returned JSON)
