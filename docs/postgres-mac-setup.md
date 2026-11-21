# تجهيز PostgreSQL على جهاز Mac وربطه بالمشروع (من شبكات مختلفة)

> **الفكرة:** جهاز الـ Mac هيبقى "سيرفر" قاعدة البيانات، وجهاز الـ Windows (جهاز التطوير) هيتصل بيه من أي مكان.
>
> **المشكلة:** الجهازين **مش على نفس الشبكة**.
>
> **الحل:** برنامج **Tailscale**، وهو بيعمل شبكة خاصة ومشفرة بين أجهزتك، كأنهم على نفس الـ Wi-Fi، من غير ما تفتح أي بورت في الراوتر. مجاني للاستخدام الشخصي.

---

## 🎯 المطلوب منك في الآخر

| المعلومة | القيمة | تبعتهالي؟ |
|---|---|---|
| Tailscale IP بتاع الـ Mac | بيبدأ بـ `100.`، مثلاً `100.101.102.103` | ✅ أيوه |
| البورت | `5432` | ✅ أيوه |
| اسم قاعدة البيانات | `drug_assistant` | ✅ أيوه |
| اسم المستخدم | `drug_app` | ✅ أيوه |
| الباسورد | اللي هتختاره | ❌ **لا**، تكتبه بنفسك في ملف `.env` على الـ Windows |
| نتيجة اختبار الاتصال | `TcpTestSucceeded : True` | ✅ أيوه |

---

## الجزء الأول: ربط الجهازين بـ Tailscale

### الخطوة 1: تثبيت Tailscale على الجهازين

**على الـ Mac:**
1. نزّل Tailscale من الـ **Mac App Store**، أو من `tailscale.com/download`.
2. افتحه، وهيظهر أيقونة في شريط القوائم فوق.
3. دوس **Log in** وسجّل بحساب (Google أو Microsoft أو GitHub).
4. لو طلب صلاحية **VPN configuration**، دوس **Allow**.

**على الـ Windows:**
1. نزّل Tailscale من `tailscale.com/download` وثبّته.
2. هيظهر أيقونة جنب الساعة تحت.
3. سجّل دخول **بنفس الحساب** اللي استخدمته على الـ Mac.

> ⚠️ **لازم الحساب يكون واحد على الجهازين**، وإلا مش هيشوفوا بعض.

---

### الخطوة 2: معرفة الـ Tailscale IP للجهازين

**على الـ Mac:** دوس على أيقونة Tailscale فوق، وهتلاقي اسم الجهاز وجنبه IP بيبدأ بـ `100.`.

📝 **اكتبه**، مثلاً `100.101.102.103`. ده **IP الـ Mac**.

**على الـ Windows:** افتح PowerShell واكتب:

```powershell
tailscale ip -4
```

📝 **اكتبه**، مثلاً `100.90.80.70`. ده **IP الـ Windows** وهتحتاجه في الخطوة 7.

> 💡 **ميزة:** الـ IPs دي **ثابتة**، مش بتتغير حتى لو غيّرت الـ Wi-Fi أو اتنقلت مكان تاني.

**اختبار سريع من الـ Windows** (اكتب IP الـ Mac):

```powershell
ping 100.101.102.103
```

✅ لو جالك رد (`Reply from...`)، يبقى الجهازين شايفين بعض.

---

## الجزء الثاني: تثبيت PostgreSQL على الـ Mac

كل الأوامر هنا تتكتب في تطبيق **Terminal**. افتحه من Spotlight (`⌘ + Space`) واكتب `Terminal`.

### الخطوة 3: تثبيت Homebrew (لو مش متثبت)

اعرف الأول هو متثبت ولا لأ:

```bash
brew --version
```

- لو طلع رقم إصدار، **اتخطى الخطوة دي**.
- لو طلع `command not found`، ثبّته بالأمر ده:

```bash
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
```

> ⚠️ في آخر التثبيت هيطبعلك أمرين تحت **Next steps** بيبدأوا بـ `echo` و`eval`. **انسخهم وشغّلهم** وإلا الأمر `brew` مش هيشتغل.

---

### الخطوة 4: تثبيت PostgreSQL وتشغيله

```bash
brew install postgresql@18
brew services start postgresql@18
```

بعدها خلّي أوامر PostgreSQL متاحة في الـ Terminal:

```bash
echo 'export PATH="$(brew --prefix postgresql@18)/bin:$PATH"' >> ~/.zshrc
source ~/.zshrc
```

**تأكد إنه شغال:**

```bash
psql postgres -c "SELECT version();"
```

✅ المفروض يطبع سطر فيه `PostgreSQL 18...`.

---

### الخطوة 5: إنشاء مستخدم وقاعدة بيانات للمشروع

```bash
psql postgres
```

هتلاقي السطر بقى شكله `postgres=#`. اكتب الأوامر دي **واحد واحد**:

```sql
CREATE ROLE drug_app WITH LOGIN;
\password drug_app
```

هيطلب منك تكتب الباسورد مرتين. الحروف **مش هتظهر** وانت بتكتب، وده طبيعي.

> 💡 **اختار باسورد قوي** (16 حرف أو أكتر) و**احفظه**. يفضل يكون حروف وأرقام بس، عشان الرموز زي `@` و`#` و`:` بتعمل مشاكل في رابط الاتصال.

بعدها:

```sql
CREATE DATABASE drug_assistant OWNER drug_app ENCODING 'UTF8' TEMPLATE template0;
\q
```

> 💡 `ENCODING 'UTF8'` ضروري عشان قاعدة البيانات تقدر تخزّن الكلام العربي.

---

### الخطوة 6: السماح لـ PostgreSQL باستقبال اتصالات من بره الجهاز

```bash
nano "$(psql postgres -tAc 'SHOW config_file')"
```

1. اضغط `Ctrl + W` واكتب `listen_addresses` ثم `Enter`.
2. هتلاقي السطر كده:
   ```
   #listen_addresses = 'localhost'
   ```
3. عدّله بحيث يبقى **من غير `#` في أوله**:
   ```
   listen_addresses = '*'
   ```
4. احفظ واخرج: `Ctrl + O`، ثم `Enter`، ثم `Ctrl + X`.

> 💡 ده آمن هنا: الراوتر مش فاتح البورت، فالوحيد اللي يقدر يوصل من بره هو أجهزة Tailscale بتاعتك. وكمان الخطوة الجاية بتسمح لجهاز واحد بس.

---

### الخطوة 7: السماح لجهاز الـ Windows بس

```bash
nano "$(psql postgres -tAc 'SHOW hba_file')"
```

1. انزل لآخر الملف بالأسهم.
2. أضف السطر ده في **آخر الملف**، واكتب **Tailscale IP بتاع الـ Windows** من الخطوة 2 مكان المثال:
   ```
   host    drug_assistant    drug_app    100.90.80.70/32    scram-sha-256
   ```
3. احفظ واخرج: `Ctrl + O`، ثم `Enter`، ثم `Ctrl + X`.

> 💡 **معنى السطر:** اسمح للمستخدم `drug_app` بس، يدخل على قاعدة `drug_assistant` بس، من جهاز الـ Windows بس، وبباسورد مشفر.

---

### الخطوة 8: إعادة تشغيل PostgreSQL

```bash
brew services restart postgresql@18
```

**اختبر محلياً على الـ Mac:**

```bash
psql -h 127.0.0.1 -U drug_app -d drug_assistant -c "SELECT current_user;"
```

✅ هيطلب الباسورد، والمفروض يطبع `drug_app`.

---

### الخطوة 9: إعدادات الـ Mac نفسه

#### أ. الـ Firewall

افتح **System Settings ← Network ← Firewall**:

- لو **مقفول** (Off): مش محتاج تعمل حاجة.
- لو **مفتوح** (On): أول ما الـ Windows يحاول يتصل، هتظهر على الـ Mac رسالة بتسأل *"Do you want the application postgres to accept incoming network connections?"*، فاختار **Allow**.
  - لو الرسالة ما ظهرتش والاتصال مش شغال: ادخل على **Options**، ثم دوس **+**، واضغط `⌘ + Shift + G` واكتب المسار اللي بيطلعه الأمر ده، ثم خليه **Allow incoming connections**:
    ```bash
    echo "$(brew --prefix postgresql@18)/bin/postgres"
    ```

#### ب. منع الـ Mac من النوم 😴

لو الـ Mac نام، قاعدة البيانات هتقف.

- **iMac أو Mac mini أو Mac Studio:** من **System Settings ← Energy**، فعّل **Prevent automatic sleeping when the display is off**.
- **MacBook:** خليه على الشاحن، ومن **System Settings ← Battery ← Options** فعّل **Prevent automatic sleeping on power adapter when the display is off**.

#### ج. تشغيل تلقائي

- PostgreSQL بيشتغل تلقائياً **بعد ما تسجّل دخول** على الـ Mac. يعني لو الـ Mac اتعمله restart، لازم حد يسجّل دخول عليه.
- **Tailscale** كمان لازم يكون شغال ومتصل. من إعداداته فعّل **Launch at login**.

---

## الجزء الثالث: على جهاز الـ Windows

### الخطوة 10: اختبار الاتصال

تأكد إن Tailscale شغال على الـ Windows، وبعدين اكتب في PowerShell (**Tailscale IP بتاع الـ Mac**):

```powershell
Test-NetConnection 100.101.102.103 -Port 5432
```

✅ المفروض تشوف:

```
TcpTestSucceeded : True
```

❌ لو طلع `False`، شوف جدول حل المشاكل تحت.

---

### الخطوة 11: إنشاء ملف `.env`

في مجلد المشروع `drug-information-assistant-backend`، اعمل ملف اسمه `.env` (من غير أي امتداد) وحط فيه السطر ده، بعد ما تعدّل **الباسورد** و**Tailscale IP بتاع الـ Mac**:

```
DATABASE_URL="postgresql://drug_app:الباسورد_هنا@100.101.102.103:5432/drug_assistant?schema=public"
```

> 🔒 ملف `.env` **مش بيترفع على git** (مستبعد في `.gitignore`). **ما تبعتهوش في الشات.**

---

## 🛠️ حل المشاكل

| المشكلة | السبب المحتمل | الحل |
|---|---|---|
| `ping` مش بيرد | Tailscale مقفول على أحد الجهازين، أو حسابين مختلفين | افتح Tailscale على الجهازين وتأكد إنهم **Connected** وبنفس الحساب |
| `ping` بيرد، لكن `TcpTestSucceeded : False` | الـ Firewall على الـ Mac، أو `listen_addresses` | راجع الخطوتين 6 و9-أ، وتأكد إنك عملت restart (الخطوة 8) |
| كان شغال ووقف فجأة | الـ Mac نام، أو Tailscale فصل، أو الـ Mac اتعمله restart | راجع الخطوة 9-ب و9-ج |
| `no pg_hba.conf entry for host` | IP الـ Windows في الخطوة 7 غلط | اعمل `tailscale ip -4` على الـ Windows، وصحّح السطر، واعمل restart |
| `password authentication failed` | الباسورد في `.env` غلط | اعمل `\password drug_app` تاني على الـ Mac وحدّث `.env` |
| `brew: command not found` | Homebrew مش في الـ PATH | شغّل أوامر **Next steps** من الخطوة 3 |
| `psql: command not found` | PATH مش متحدّث | شغّل أوامر الـ PATH في الخطوة 4، أو افتح Terminal جديد |
| `tailscale: command not found` على الـ Windows | الـ PowerShell مفتوح من قبل التثبيت | اقفل PowerShell وافتحه تاني، أو خد الـ IP من أيقونة Tailscale |

**عشان تشوف أخطاء PostgreSQL على الـ Mac:**

```bash
tail -n 30 "$(brew --prefix)/var/log/postgresql@18.log"
```

---

## 🔐 ملاحظات أمان

- ❌ **ما تعملش port forwarding للبورت `5432` في الراوتر**، ومش محتاجه أصلاً مع Tailscale.
- 🔑 ما تستخدمش مستخدم الـ admin في المشروع، استخدم `drug_app` بس.
- 👥 لو حد تاني من الفريق محتاج يوصل، ضيفه من لوحة Tailscale، وضيف الـ IP بتاعه في `pg_hba.conf` بسطر جديد.
- 🧪 الإعداد ده **للتطوير بس**. الـ production محتاج سيرفر حقيقي وSSL ونسخ احتياطية.

---

## ✅ قائمة التأكد النهائية

- [ ] Tailscale متثبت ومتصل على الجهازين بنفس الحساب (الخطوة 1)
- [ ] `ping` من الـ Windows للـ Mac شغال (الخطوة 2)
- [ ] PostgreSQL متثبت وشغال على الـ Mac (الخطوة 4)
- [ ] المستخدم `drug_app` وقاعدة `drug_assistant` موجودين (الخطوة 5)
- [ ] `listen_addresses = '*'` (الخطوة 6)
- [ ] سطر `pg_hba.conf` فيه Tailscale IP بتاع الـ Windows (الخطوة 7)
- [ ] عملت restart (الخطوة 8)
- [ ] الـ Firewall سامح، والـ Mac مش هينام، وTailscale بيشتغل مع الدخول (الخطوة 9)
- [ ] `Test-NetConnection` طلع `True` (الخطوة 10)
- [ ] ملف `.env` فيه `DATABASE_URL` (الخطوة 11)

**لما كل دول يتعلموا ✓، ابعتلي:** Tailscale IP بتاع الـ Mac، ونتيجة `Test-NetConnection`، وإن ملف `.env` جاهز، وأنا أكمّل المرحلة 4 (Prisma والجداول).
