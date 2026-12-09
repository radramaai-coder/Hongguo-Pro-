# Hongguo Downloader Pro — Native Android Studio Project (Kotlin + Media3 GPU H.264)

Native Android app built with **Kotlin + Jetpack Compose + Google Media3 Transformer (Hardware GPU `MediaCodec`)** for fast HEVC → H.264 Full HD transcoding (~5–8s/episode), parallel downloads, Foreground Service background queue, and direct saving into `/Movies/HongguoDownloader/` (instantly visible in CapCut & Gallery).

---

## វិធី Build ចេញជាឯកសារ `.apk`

### វិធីទី ១ — Build ដោយឥតគិតថ្លៃតាម GitHub Actions (មិនបាច់មានកុំព្យូទ័រ!)
1. ពន្លាឯកសារ `HongguoDownloaderPro-AndroidStudio.zip`។
2. បង្កើត Repository ថ្មីមួយលើ [GitHub.com](https://github.com/new) ហើយ Upload ឯកសារទាំងអស់ក្នុង Folder នេះចូល (រួមទាំង Folder `.github/workflows/build-apk.yml`)។
3. ចូល Tab **Actions** លើ GitHub → រង់ចាំប្រហែល 2–3 នាទី។
4. ចុចលើ Workflow ដែលជោគជ័យ → ទាញយក **Artifacts → `HongguoDownloaderPro-APK`** ហើយដំឡើង `.apk` លើទូរស័ព្ទ Android របស់អ្នក!

### វិធីទី ២ — Build តាម Android Studio (PC / Mac)
1. បើក **Android Studio** (Ladybug / Meerkat ឬថ្មីជាងនេះ, JDK 17)។
2. ចុច **Open** → ជ្រើស Folder `HongguoDownloaderPro` នេះ។
3. រង់ចាំ Gradle Sync រួច → ចុច **Build → Build Bundle(s) / APK(s) → Build APK(s)**។
4. ឯកសារ APK ស្ថិតនៅ៖ `app/build/outputs/apk/debug/app-debug.apk`។

---

## កំណត់ចំណាំ (Server URL)
- ក្នុង Settings របស់ App មានភ្ជាប់ **API Server URL** ស្រាប់ហើយ ឬអ្នកអាចប្ដូរទៅ URL របស់អ្នកផ្ទាល់បានគ្រប់ពេល។
- ការបំប្លែងវីដេអូ **HEVC → H.264 Full HD** ដំណើរការ **100% លើឈីប GPU ទូរស័ព្ទផ្ទាល់** តាម AndroidX Media3 `Transformer` (`MediaCodec`)។
