# Ruko: an on-device pause button for UPI scams

**Live demo:** https://tathagata-ghosh-developer.github.io/ruko/

**Video (25 s):** https://tathagata-ghosh-developer.github.io/ruko/demo.mp4

iQOO Builders Cup, India Edition. Track: FinTech and Commerce. Round 1 (idea).

## The idea

Most UPI fraud is not a hacked account. A person is talked into paying with their own PIN, so the bank sees a normal payment. The signs that give the scam away are only visible on the phone: a live call from an unknown number, a screen-sharing app, a lure SMS ten minutes earlier, a QR whose name doesn't match the shop.

Ruko runs on the phone and reads that context at the moment of payment.

- **Low risk:** nothing happens. Most payments never see Ruko.
- **Medium risk:** a one-line warning, spoken in any of the 22 scheduled Indian languages or English.
- **High risk:** the payment pauses and a trusted family member gets a one-tap approve or block request.

## What the phone does

| Signal | Phone source |
|---|---|
| Live call with an unknown number | Call state (`TelephonyCallback`) + contacts. No call audio. |
| Screen sharing / remote access running | Screen-capture state, installed remote-access packages |
| Scam-pattern SMS in the last 30 min | On-device SMS classifier |
| QR payee name doesn't match the shop | Camera: QR decode + text recognition of the shop sign |
| "Enter PIN to receive" request | Merchant payment-request intent and note text |
| New payee, unusual amount | Local payment history, kept on device |

A gradient-boosted model scores the snapshot in milliseconds. A small 4-bit language model writes one sentence explaining why, and Android text-to-speech reads it in Bengali, Hindi or English. Nothing leaves the phone.

## Why now

- UPI fraud: 12.64 lakh cases, ₹981 crore lost in FY2024-25 (Ministry of Finance, Lok Sabha, Dec 2025).
- Cyber-financial fraud: ₹22,845 crore lost in 2024 (MHA, Lok Sabha, Jul 2025).
- "Digital arrest" scams: ₹1,935 crore lost in 2024 across 1.24 lakh cases (MHA, Rajya Sabha, Mar 2025).

Existing defences each see one slice: the screen-share warning in some payment apps, caller-ID and family call blocking, bank-side mule detection (RBI MuleHunter.AI), DoT's Financial Fraud Risk Indicator for phone numbers. None of them combines the payer's own phone context at the moment of payment with a family approval step.

## Prototype plan (Dec 16 to 20)

1. Android app (Kotlin, Jetpack Compose): call-state, notification and screen-capture collectors; encrypted local payment log.
2. CameraX + ML Kit for QR decode and shop-sign text; payee-name match.
3. Risk model: retrain the PaySim XGBoost from [upi-fraud-detection](https://github.com/Tathagata-Ghosh-Developer/upi-fraud-detection) with context features, export to ONNX / TFLite, measure on-device latency.
4. Explainer: quantized ~0.5B model for one-line reasons + Android TTS, with a template fallback.
5. Guardian pairing (approve / block), demo video, and a test on 20 scripted scam sessions and 20 normal ones, reporting false alarms.

## About this demo

A static page (HTML, CSS, vanilla JS) with four scripted scenarios on a simulated phone. The risk score on the right is computed live in the browser by a small logistic scorer whose weights are hand-set for the demo. Motion uses closed-form damped springs. The voice buttons use the browser's Web Speech API when a Bengali or Hindi voice is installed.

Run locally:

```bash
python -m http.server 8000
# open http://localhost:8000
```

Built by Tathagata Ghosh, IISc Bangalore.
