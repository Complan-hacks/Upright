# Upright

**Sit well. Drink up. Rest your eyes. Your buddy thrives.**

Upright turns everyday desk and study chores into an interactive browser game powered by your existing webcam[cite: 1]. Instead of nagging pop-ups, wearables, or manual logging, your posture, hydration, and eye care directly control a 3D desk buddy—with live video staying strictly on your device[cite: 1].

---

## The Problem & Why It Matters

People working or studying at screens for hours—averaging **8.8 hours a day** in a survey of 200 Indian software professionals—gradually sink into a slouch, leave water bottles untouched, and stare without blinking without noticing in the moment[cite: 1].

* **Directly affected:** Software engineers, office staff, students, support/BPO agents, designers, video editors, data/accounts workers, and online teachers[cite: 1].
* **Indirectly affected:** Teams and employers losing productivity and working hours, families dealing with strain and fatigue, and clinicians treating downstream musculoskeletal and eye issues[cite: 1].
* **Evidence:**
  * **72%** reported work-related body pain or strain over the past 12 months (200 Indian software professionals, 2025)[cite: 1].
  * **66%** reported work-related muscle and joint pain in a meta-analysis of Indian IT professionals (2025)[cite: 1].
  * **66%** pooled computer vision syndrome prevalence across 45 studies of computer users (2023)[cite: 1].
  * **54%** reported current muscle and joint pain (214 IT professionals in Pune, 2022)[cite: 1].
  * **51%** reported neck pain (200 college students using laptops)[cite: 1].
* **Productivity & Global Impact:** Common pain costs an estimated **4.6 hours per week** per affected US worker (**$61.2B** estimated annual cost to the US workforce), with **76.6%** of lost time occurring as reduced on-the-job performance rather than absence[cite: 1]. Globally, low back pain affected **619 million** people in 2020 and is projected by the WHO to reach **843 million** by 2050[cite: 1].

---

## How the Game Works

You play by doing the real-world habit—no buttons or manual logging required[cite: 1]:

| Chore / Habit | Real-World Action | Reward | Consequence If Skipped |
| :--- | :--- | :--- | :--- |
| **Sit upright** | Maintain calibrated upright posture | Health repairs, XP builds | Armour drains first, then health |
| **Drink water** | Raise a cup or bottle to sip | **Coolant Flush**: full armour restoration + XP | Armour remains damaged |
| **Rest your eyes** | Blink naturally and take screen breaks | Warning clears + XP | Buddy becomes sleepy[cite: 1] |

### Niche Desk & Study Scenarios

* **Developers:** Warns when your chin creeps toward the monitor while debugging before the buddy takes damage[cite: 1].
* **Students during exam week:** Uses your own calibrated upright pose as the reference while studying long hours[cite: 1].
* **Support & BPO agents:** Rewards a quick sip between calls with a Coolant Flush when a bottle would otherwise sit untouched[cite: 1].
* **Designers & video editors:** Flags low blink rates during fine-detail visual work[cite: 1].
* **Data entry & accounts staff:** Pauses posture penalties while shifting focus between physical documents and screens[cite: 1].
* **Online teachers:** Tracks session history across back-to-back camera sessions[cite: 1].

---

## Key Features & Why Each Exists

* **Personal calibration:** Compares your posture against your own baseline rather than a rigid generic angle[cite: 1].
* **Amber warning before damage:** Gives a brief window to correct posture before health or armour drops[cite: 1].
* **3D buddy with health, armour, and moods:** Creates emotional stakes that are harder to ignore than generic alerts[cite: 1].
* **Sip detection:** Recognizes drinking motions so hydration is tracked automatically without pressing a button[cite: 1].
* **Blink warning:** Catches prolonged staring and low blink rates during screen-heavy tasks[cite: 1].
* **Smart movement pauses:** Accounts for looking away, stretching, or leaning forward briefly so normal movement isn't misread as slouching[cite: 1].
* **XP, levels, and new mech parts:** Provides ongoing progression to keep habits engaging over time[cite: 1].
* **Session history & optional coach tip:** Summarizes each session and offers a focused next step on demand[cite: 1].

### How Upright Compares

| Existing Option | How It Works | How Upright Differs |
| :--- | :--- | :--- |
| **UPRIGHT GO** | Wearable hardware (~$60–$80) that vibrates on slouch | No extra hardware to buy, wear, or charge[cite: 1] |
| **Posture phone apps** | Mobile/camera tracking apps, often subscription-based | Runs directly in a desktop browser where you already work[cite: 1] |
| **Timer reminders** | Periodic pop-ups on a fixed schedule | Reacts dynamically to actual posture, sips, and blinks[cite: 1] |

---

## Before & After

* **Before:** Slouching unnoticed for an hour, leaving water untouched, dismissing forgotten pop-up reminders, and having no session record[cite: 1].
* **With Upright:** Warnings appear within seconds of sustained slouching, sips trigger a Coolant Flush, ignoring habits visibly affects your buddy, and sessions are logged with history and optional coaching[cite: 1].

---

## Architecture & Privacy

Upright is designed around **local-first computer vision**[cite: 1]:

1. **Webcam (In-Browser):** Captures live frames locally; **raw video is never uploaded** to a server[cite: 1].
2. **MediaPipe Tasks Vision:** Runs pose, face, and object landmarks directly in the browser[cite: 1].
3. **Rules Engine:** Evaluates posture alignment, sip events, blink patterns, and movement pauses[cite: 1].
4. **Game & 3D Renderer (Three.js):** Updates buddy health, armour, XP, levels, facial expressions, and audio feedback[cite: 1].
5. **Local Storage:** Persists session history and user settings locally[cite: 1].
6. **Optional Coach Tip (Vercel + Gemini):** Only when requested, a Vercel function sends **6 anonymized session summary numbers** to Gemini to generate a concise coaching tip[cite: 1].

### Tech Stack & Verification

* **Frontend & 3D:** JavaScript, Vite, Three.js, installable web app (PWA)[cite: 1]
* **Vision & AI:** MediaPipe Tasks Vision (client-side), Gemini via Vercel serverless function (on-demand coach tip)[cite: 1]
* **Build & Testing:** Built with Antigravity; verified with **49 automated tests** and **replayed video clips**[cite: 1]

---

# Start the development server
npm run dev
