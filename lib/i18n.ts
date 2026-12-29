// Pure UI localization dictionary for SAMATVA Phase 6 (EN / HI / MR).
// Note: Supported UI language is distinct from live AI provider capability.

export type UiLang = 'en-IN' | 'hi-IN' | 'mr-IN'

export function normalizeLang(raw: string | null | undefined): UiLang {
  if (raw === 'hi-IN' || raw === 'mr-IN' || raw === 'en-IN') return raw
  return 'en-IN'
}

export function langShortLabel(lang: UiLang): string {
  return lang === 'mr-IN' ? 'मराठी' : lang === 'hi-IN' ? 'हिंदी' : 'English'
}

export type I18nKey =
  | 'nav_home'
  | 'nav_explore'
  | 'nav_ask'
  | 'nav_activity'
  | 'nav_scan'
  | 'nav_trade'
  | 'nav_workspace'
  | 'nav_account'
  | 'nav_market'
  | 'nav_merchant'
  | 'nav_supplier'
  | 'nav_sign_out'
  | 'personal'
  | 'selling'
  | 'supplying'
  | 'buying'
  | 'services_mode'
  | 'home_prompt'
  | 'home_request'
  | 'composer_placeholder'
  | 'btn_review'
  | 'btn_speak'
  | 'btn_photo'
  | 'btn_explore'
  | 'btn_find_service'
  | 'home_destinations'
  | 'home_buy'
  | 'home_buy_hint'
  | 'home_service_hint'
  | 'home_start'
  | 'home_start_hint'
  | 'home_manage'
  | 'home_manage_hint'
  | 'home_access_hint'
  | 'home_supply'
  | 'home_supply_hint'
  | 'home_grow'
  | 'home_grow_hint'
  | 'btn_run_business'
  | 'continue_heading'
  | 'see_activity'
  | 'activity_partial'
  | 'caught_up'
  | 'caught_up_sub'
  | 'example_project'
  | 'example_meal'
  | 'example_kitchen'
  | 'example_cement'
  | 'sim_badge'
  | 'sim_notice'
  | 'live_status'
  | 'offline_status'
  | 'reconnecting_status'
  | 'review_heading'
  | 'correction_placeholder'
  | 'btn_apply_edit'
  | 'btn_read_summary'
  | 'btn_stop_audio'
  | 'btn_clear'
  | 'btn_choose_shop'
  | 'btn_send_enquiry'
  | 'btn_send_service'
  | 'confirm_date'
  | 'pickup_area'
  | 'pickup_only_note'
  | 'no_match'
  | 'activity_title'
  | 'activity_needs_you'
  | 'activity_waiting'
  | 'activity_completed'
  | 'activity_all_workspaces'
  | 'scan_title'
  | 'scan_subtitle'
  | 'scan_personal_note'
  | 'scan_po'
  | 'scan_invoice'
  | 'scan_delivery'
  | 'sync_stale_notice'
  | 'mic_disabled_note'
  | 'mic_denied_note'
  | 'mic_unsupported_note'
  | 'mic_listening_note'

const STRINGS: Record<UiLang, Record<I18nKey, string>> = {
  'en-IN': {
    nav_home: 'Home',
    nav_explore: 'Explore',
    nav_ask: 'Ask Sam',
    nav_activity: 'Activity',
    nav_scan: 'Scan',
    nav_trade: 'Trade',
    nav_workspace: 'Workspace',
    nav_account: 'Account',
    nav_market: 'Grocery basket',
    nav_merchant: 'Shop desk',
    nav_supplier: 'Supplier desk',
    nav_sign_out: 'Sign out',
    personal: 'Personal',
    selling: 'Selling',
    supplying: 'Supplying',
    buying: 'Buying',
    services_mode: 'Services',
    home_prompt: 'What do you need today?',
    home_request: 'Ask, upload or type',
    composer_placeholder: 'Ask for goods, services or help with a task',
    btn_review: 'Review',
    btn_speak: 'Speak',
    btn_photo: 'Photo',
    btn_explore: 'Browse products',
    btn_find_service: 'Find services',
    home_destinations: 'Quick destinations',
    home_buy: 'Buy products',
    home_buy_hint: 'Shop from local businesses',
    home_service_hint: 'Find professionals and request quotes',
    home_start: 'Start a business',
    home_start_hint: 'Set up your business profile',
    home_manage: 'Manage business',
    home_manage_hint: 'Manage orders, stock and services',
    home_access_hint: 'Check your workspace access',
    home_supply: 'Source & supply',
    home_supply_hint: 'Review requests and wholesale quotes',
    home_grow: 'Grow business',
    home_grow_hint: 'Find local business partners',
    btn_run_business: 'My business',
    continue_heading: 'Continue',
    see_activity: 'All activity',
    activity_partial: 'Some tasks couldn’t load. Refresh to try again.',
    caught_up: 'You’re caught up',
    caught_up_sub: 'No decisions waiting right now. Start a request or browse local shops.',
    example_project: '30 A5 notebooks and binding for 2 reports on Saturday',
    example_meal: 'Paneer bhaji for two, we have onions at home',
    example_kitchen: '25 kg basmati rice for the kitchen',
    example_cement: '2 bags of 50 kg cement',
    sim_badge: 'Sample AI',
    sim_notice: 'Simulated assistant active (no live provider calls). Review every item before sending.',
    live_status: 'Live',
    offline_status: 'Offline',
    reconnecting_status: 'Reconnecting…',
    review_heading: 'Review your request',
    correction_placeholder: 'Edit, e.g. “Make notebooks 24, remove binding”',
    btn_apply_edit: 'Update',
    btn_read_summary: 'Read summary',
    btn_stop_audio: 'Stop',
    btn_clear: 'Clear',
    btn_choose_shop: 'Choose a shop',
    btn_send_enquiry: 'Send enquiry',
    btn_send_service: 'Request quote',
    confirm_date: 'Confirm exact date (IST)',
    pickup_area: 'Pickup or service area',
    pickup_only_note: 'Enquiries check shop pickup only. Shared delivery slots stay on Grocery basket.',
    no_match: 'Could not match that item yet. Try another name or browse products.',
    activity_title: 'Activity & tasks',
    activity_needs_you: 'Needs you',
    activity_waiting: 'Waiting',
    activity_completed: 'Completed',
    activity_all_workspaces: 'All your workspaces',
    scan_title: 'Scan a document',
    scan_subtitle: 'Choose what you are checking before uploading privately.',
    scan_personal_note: 'Open Ask Sam and tap the camera to read a printed list on your device. Personal photos stay out of merchant storage.',
    scan_po: 'Purchase order',
    scan_invoice: 'Supplier invoice',
    scan_delivery: 'Check delivery',
    sync_stale_notice: 'Connection paused. Refresh before confirming changes.',
    mic_disabled_note: 'Microphone capture is turned off in sample mode. Type or edit your request below.',
    mic_denied_note: 'Microphone permission was denied. You can type your request below instead.',
    mic_unsupported_note: 'Voice recording is not available in this browser. Type your request below.',
    mic_listening_note: 'Listening… tap Stop when finished.',
  },
  'hi-IN': {
    nav_home: 'होम',
    nav_explore: 'खोजें',
    nav_ask: 'पूछें',
    nav_activity: 'गतिविधि',
    nav_scan: 'स्कैन',
    nav_trade: 'व्यापार',
    nav_workspace: 'कार्यस्थल',
    nav_account: 'खाता',
    nav_market: 'राशन टोकरी',
    nav_merchant: 'दुकान डेस्क',
    nav_supplier: 'सप्लायर डेस्क',
    nav_sign_out: 'साइन आउट',
    personal: 'व्यक्तिगत',
    selling: 'बिक्री',
    supplying: 'आपूर्ति',
    buying: 'खरीद',
    services_mode: 'सेवाएँ',
    home_prompt: 'आपको क्या चाहिए?',
    home_request: 'पूछें, अपलोड करें या लिखें',
    composer_placeholder: 'जैसे “शनिवार को ३० कॉपियाँ”',
    btn_review: 'देखें',
    btn_speak: 'बोलें',
    btn_photo: 'फ़ोटो',
    btn_explore: 'सामान देखें',
    btn_find_service: 'सेवा खोजें',
    home_destinations: 'मुख्य विकल्प',
    home_buy: 'सामान खरीदें',
    home_buy_hint: 'आसपास की दुकानों से खरीदें',
    home_service_hint: 'सेवा देने वालों से दर पूछें',
    home_start: 'व्यवसाय शुरू करें',
    home_start_hint: 'अपने व्यवसाय की प्रोफ़ाइल बनाएँ',
    home_manage: 'व्यवसाय सँभालें',
    home_manage_hint: 'ऑर्डर, स्टॉक और सेवाएँ सँभालें',
    home_access_hint: 'अपने कार्यक्षेत्र और अनुमतियाँ देखें',
    home_supply: 'खरीद और आपूर्ति',
    home_supply_hint: 'माँग और थोक दरें देखें',
    home_grow: 'व्यवसाय बढ़ाएँ',
    home_grow_hint: 'स्थानीय व्यावसायिक साझेदार खोजें',
    btn_run_business: 'व्यवसाय चलाएँ',
    continue_heading: 'आगे बढ़ाएँ',
    see_activity: 'सारी गतिविधि',
    activity_partial: 'कुछ कार्य लोड नहीं हुए। फिर से कोशिश करने के लिए पेज रीफ़्रेश करें।',
    caught_up: 'सब पूरा है',
    caught_up_sub: 'अभी कोई निर्णय लंबित नहीं है। नया अनुरोध शुरू करें या सामान देखें।',
    example_project: 'शनिवार को 30 A5 कॉपियाँ और 2 रिपोर्ट की बाइंडिंग',
    example_meal: 'दो लोगों के लिए पनीर की सब्ज़ी, प्याज़ घर पर है',
    example_kitchen: 'रसोई के लिए 25 किलो बासमती चावल',
    example_cement: '50 किलो सीमेंट के 2 बैग',
    sim_badge: 'सैंपल AI',
    sim_notice: 'सिमुलेशन मोड चालू है (कोई लाइव कॉल नहीं)। भेजने से पहले हर आइटम जाँचें।',
    live_status: 'लाइव',
    offline_status: 'ऑफ़लाइन',
    reconnecting_status: 'फिर जुड़ रहा है…',
    review_heading: 'अपना अनुरोध जाँचें',
    correction_placeholder: 'बदलें, जैसे “कॉपियाँ 24 करें, बाइंडिंग हटाएँ”',
    btn_apply_edit: 'बदलें',
    btn_read_summary: 'सारांश सुनें',
    btn_stop_audio: 'रोकें',
    btn_clear: 'हटाएँ',
    btn_choose_shop: 'दुकान चुनें',
    btn_send_enquiry: 'पूछताछ भेजें',
    btn_send_service: 'कोटेशन माँगें',
    confirm_date: 'सही तारीख़ पक्की करें (IST)',
    pickup_area: 'पिकअप या सेवा का क्षेत्र',
    pickup_only_note: 'पूछताछ केवल दुकान से पिकअप के लिए है। साझा डिलीवरी राशन टोकरी पर मिलेगी।',
    no_match: 'यह आइटम अभी नहीं मिला। दूसरा नाम लिखें या सामान देखें।',
    activity_title: 'गतिविधि और कार्य',
    activity_needs_you: 'आपकी बारी',
    activity_waiting: 'प्रतीक्षा में',
    activity_completed: 'पूरा हुआ',
    activity_all_workspaces: 'आपके सभी कार्यस्थल',
    scan_title: 'दस्तावेज़ स्कैन करें',
    scan_subtitle: 'निजी अपलोड से पहले चुनें कि आप क्या जाँच रहे हैं।',
    scan_personal_note: 'Ask Sam में कैमरा दबाकर अपने डिवाइस पर छपी सूची पढ़ें। निजी फ़ोटो दुकान के स्टोरेज में नहीं जातीं।',
    scan_po: 'खरीद ऑर्डर',
    scan_invoice: 'सप्लायर बिल',
    scan_delivery: 'डिलीवरी जाँचें',
    sync_stale_notice: 'कनेक्शन रुका हुआ है। पुष्टि करने से पहले रिफ्रेश करें।',
    mic_disabled_note: 'सैंपल मोड में माइक्रोफ़ोन बंद है। नीचे टाइप या एडिट करें।',
    mic_denied_note: 'माइक्रोफ़ोन की अनुमति नहीं मिली। नीचे टाइप करें।',
    mic_unsupported_note: 'इस ब्राउज़र में रिकॉर्डिंग उपलब्ध नहीं है। नीचे टाइप करें।',
    mic_listening_note: 'सुन रहा है… पूरा होने पर रोकें दबाएँ।',
  },
  'mr-IN': {
    nav_home: 'होम',
    nav_explore: 'शोधा',
    nav_ask: 'विचारा',
    nav_activity: 'हालचाली',
    nav_scan: 'स्कॅन',
    nav_trade: 'व्यवसाय',
    nav_workspace: 'कार्यक्षेत्र',
    nav_account: 'खाते',
    nav_market: 'किराणा टोपली',
    nav_merchant: 'दुकान डेस्क',
    nav_supplier: 'पुरवठा डेस्क',
    nav_sign_out: 'साइन आउट',
    personal: 'वैयक्तिक',
    selling: 'विक्री',
    supplying: 'पुरवठा',
    buying: 'खरेदी',
    services_mode: 'सेवा',
    home_prompt: 'तुम्हाला काय हवे आहे?',
    home_request: 'विचारा, अपलोड करा किंवा लिहा',
    composer_placeholder: 'उदा. “शनिवारी ३० वह्या”',
    btn_review: 'तपासा',
    btn_speak: 'बोला',
    btn_photo: 'फोटो',
    btn_explore: 'वस्तू पहा',
    btn_find_service: 'सेवा शोधा',
    home_destinations: 'मुख्य पर्याय',
    home_buy: 'वस्तू खरेदी',
    home_buy_hint: 'जवळच्या दुकानांतून खरेदी करा',
    home_service_hint: 'सेवा पुरवठादारांकडून दर मागवा',
    home_start: 'व्यवसाय सुरू करा',
    home_start_hint: 'व्यवसायाची प्रोफाइल तयार करा',
    home_manage: 'व्यवसाय सांभाळा',
    home_manage_hint: 'ऑर्डर, साठा आणि सेवा सांभाळा',
    home_access_hint: 'तुमची कार्यक्षेत्रे आणि परवानग्या पहा',
    home_supply: 'खरेदी व पुरवठा',
    home_supply_hint: 'मागण्या आणि घाऊक दर पहा',
    home_grow: 'व्यवसाय वाढवा',
    home_grow_hint: 'स्थानिक व्यावसायिक भागीदार शोधा',
    btn_run_business: 'व्यवसाय चालवा',
    continue_heading: 'पुढे चालू ठेवा',
    see_activity: 'सर्व हालचाली',
    activity_partial: 'काही कामे लोड झाली नाहीत. पुन्हा प्रयत्न करण्यासाठी पेज रिफ्रेश करा.',
    caught_up: 'सर्व काम पूर्ण आहे',
    caught_up_sub: 'सध्या कोणताही निर्णय बाकी नाही. नवीन विनंती करा किंवा वस्तू पहा.',
    example_project: 'मला शनिवारी ३० ए५ वह्या हव्या आहेत आणि दोन प्रोजेक्ट्सचं स्पायरल बाइंडिंग करून घ्यायचं आहे.',
    example_meal: 'दोन जणांसाठी पनीरची भाजी. कांदे घरी आहेत.',
    example_kitchen: 'स्वयंपाकघरासाठी २५ किलो बासमती तांदूळ',
    example_cement: '५० किलो सिमेंटच्या २ गोण्या',
    sim_badge: 'सॅम्पल AI',
    sim_notice: 'सिम्युलेशन मोड सुरू आहे (कोणताही लाइव्ह कॉल नाही). पाठवण्यापूर्वी सर्व तपशील तपासा.',
    live_status: 'लाइव्ह',
    offline_status: 'ऑफलाइन',
    reconnecting_status: 'पुन्हा जोडत आहे…',
    review_heading: 'तुमची विनंती तपासा',
    correction_placeholder: 'बदल, उदा. “वह्या २४ करा, बाइंडिंग काढा”',
    btn_apply_edit: 'बदला',
    btn_read_summary: 'सारांश ऐका',
    btn_stop_audio: 'थांबा',
    btn_clear: 'पुसा',
    btn_choose_shop: 'दुकान निवडा',
    btn_send_enquiry: 'चौकशी पाठवा',
    btn_send_service: 'दर विचारा',
    confirm_date: 'नक्की तारीख निवडा (IST)',
    pickup_area: 'पिकअप किंवा सेवेचे ठिकाण',
    pickup_only_note: 'चौकशी फक्त दुकानातून पिकअपसाठी आहे. सामायिक डिलिव्हरी किराणा टोपलीवर उपलब्ध आहे.',
    no_match: 'ही वस्तू सध्या जुळली नाही. दुसरे नाव लिहा किंवा वस्तू पहा.',
    activity_title: 'हालचाली आणि कामे',
    activity_needs_you: 'तुमची कृती बाकी',
    activity_waiting: 'प्रतीक्षेत',
    activity_completed: 'पूर्ण झाले',
    activity_all_workspaces: 'तुमची सर्व कार्यक्षेत्रे',
    scan_title: 'कागदपत्र स्कॅन करा',
    scan_subtitle: 'खाजगी अपलोड करण्यापूर्वी तुम्ही काय तपासत आहात ते निवडा.',
    scan_personal_note: 'Ask Sam मध्ये कॅमेरा दाबून तुमच्या डिव्हाइसवर छापलेली यादी वाचा. वैयक्तिक फोटो दुकानाच्या स्टोरेजमध्ये जात नाहीत.',
    scan_po: 'खरेदी ऑर्डर',
    scan_invoice: 'पुरवठा बिल',
    scan_delivery: 'डिलिव्हरी तपासा',
    sync_stale_notice: 'संपर्क खंडित आहे. मंजुरीपूर्वी रिफ्रेश करा.',
    mic_disabled_note: 'सॅम्पल मोडमध्ये माइक बंद आहे. खाली टाइप किंवा बदल करा.',
    mic_denied_note: 'माइकची परवानगी मिळाली नाही. खाली टाइप करा.',
    mic_unsupported_note: 'या ब्राउझरमध्ये रेकॉर्डिंग उपलब्ध नाही. खाली टाइप करा.',
    mic_listening_note: 'ऐकत आहे… पूर्ण झाल्यावर थांबा दाबा.',
  },
}

export function t(lang: UiLang, key: I18nKey): string {
  return STRINGS[lang]?.[key] ?? STRINGS['en-IN'][key]
}

export function formatRupees(paise: number | null | undefined): string {
  if (paise === null || paise === undefined || Number.isNaN(paise)) return '—'
  const rupees = paise / 100
  return `₹${rupees.toLocaleString('en-IN', {
    minimumFractionDigits: paise % 100 === 0 ? 0 : 2,
    maximumFractionDigits: paise % 100 === 0 ? 0 : 2,
  })}`
}

export function modeDisplayLabel(
  mode: string | null | undefined,
  lang: UiLang,
): string {
  if (mode === 'sell_retail') return t(lang, 'selling')
  if (mode === 'sell_wholesale') return t(lang, 'supplying')
  if (mode === 'procure') return t(lang, 'buying')
  if (mode === 'service_provider') return t(lang, 'services_mode')
  return t(lang, 'personal')
}

export function friendlyStatusLabel(status: string, lang: UiLang): string {
  const clean = status.toLowerCase()
  if (lang === 'mr-IN') {
    const map: Record<string, string> = {
      open: 'नवीन',
      restocking: 'पुरवठा चालू',
      ready_to_offer: 'दर देण्यासाठी तयार',
      offered: 'दर पाठवला',
      customer_confirmed: 'मंजूर',
      sent: 'पाठवले',
      quoted: 'दर मिळाला',
      po_created: 'ऑर्डर दिली',
      partially_received: 'अर्धी डिलिव्हरी',
      received: 'मिळाले',
      accepted: 'स्वीकारले',
      declined: 'नाकारले',
      cancelled: 'रद्द',
      requested: 'विनंती पाठवली',
      needsconfirmation: 'खात्री बाकी',
      ready: 'तयार',
      completed: 'पूर्ण',
      expired: 'मुदत संपली',
    }
    return map[clean] ?? status.replaceAll('_', ' ')
  }
  if (lang === 'hi-IN') {
    const map: Record<string, string> = {
      open: 'नया',
      restocking: 'स्टॉक मँगवाया',
      ready_to_offer: 'दर देने को तैयार',
      offered: 'दर भेजा गया',
      customer_confirmed: 'पक्का',
      sent: 'भेजा गया',
      quoted: 'कोटेशन मिला',
      po_created: 'ऑर्डर बना',
      partially_received: 'आंशिक प्राप्ति',
      received: 'प्राप्त',
      accepted: 'स्वीकृत',
      declined: 'अस्वीकृत',
      cancelled: 'रद्द',
      requested: 'अनुरोध भेजा',
      needsconfirmation: 'पुष्टि बाकी',
      ready: 'तैयार',
      completed: 'पूरा',
      expired: 'समय समाप्त',
    }
    return map[clean] ?? status.replaceAll('_', ' ')
  }
  const map: Record<string, string> = {
    open: 'Open',
    restocking: 'Checking stock',
    ready_to_offer: 'Ready to offer',
    offered: 'Offer sent',
    customer_confirmed: 'Confirmed',
    sent: 'Sent',
    quoted: 'Quoted',
    po_created: 'PO issued',
    partially_received: 'Partially received',
    received: 'Received',
    accepted: 'Accepted',
    declined: 'Declined',
    cancelled: 'Cancelled',
    requested: 'Requested',
    needsconfirmation: 'Needs confirmation',
    ready: 'Ready',
    completed: 'Completed',
    expired: 'Expired',
    shared: 'Shared',
    acknowledged: 'Acknowledged',
    partially_resolved: 'Partially resolved',
    closed: 'Closed',
  }
  return map[clean] ?? status.replaceAll('_', ' ')
}
