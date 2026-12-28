export const captions = {
  'en-IN': ['English', 'Visit us to see what’s available today.'],
  'mr-IN': ['मराठी', 'आज काय उपलब्ध आहे ते पाहण्यासाठी आमच्या दुकानाला भेट द्या.'],
  'hi-IN': ['हिंदी', 'आज क्या उपलब्ध है, यह जानने के लिए हमारी दुकान पर आएँ।'],
  'gu-IN': ['ગુજરાતી', 'આજે શું ઉપલબ્ધ છે તે જોવા માટે અમારી દુકાનની મુલાકાત લો.'],
  'kn-IN': ['ಕನ್ನಡ', 'ಇಂದು ಏನು ಲಭ್ಯವಿದೆ ಎಂದು ನೋಡಲು ನಮ್ಮ ಅಂಗಡಿಗೆ ಭೇಟಿ ನೀಡಿ.'],
  'ta-IN': ['தமிழ்', 'இன்று என்ன கிடைக்கிறது என்பதைப் பார்க்க எங்கள் கடைக்கு வாருங்கள்.'],
} as const
export type Language = keyof typeof captions
export function subtitle(text: string, seconds: number) {
  const ms = Math.round(seconds * 1000)
  if (!text.trim() || ms < 1 || ms > 6000 || !Number.isFinite(ms)) throw Error('Invalid caption')
  const stamp = new Date(ms).toISOString().slice(11, 23).replace('.', ',')
  return [
    '1',
    '00:00:00,000 --> ' + stamp,
    text
      .trim()
      .replace(/[\r\n]+/g, '\n')
      .replaceAll('-->', '→'),
    '',
  ].join('\r\n')
}
