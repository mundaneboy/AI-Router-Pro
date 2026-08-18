function doGet() {
  return HtmlService.createHtmlOutputFromFile('index')
    .setTitle('AI Router Pro v6.0')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function routeAI(messages, systemPrompt, provider, model, apiKey, options) {
  options = options || {};
  try {
    if (options.imageGen) {
      return generateImage(messages, options.imageModel);
    }

    var finalSystemPrompt = systemPrompt || '';
    var searchSources = null;

    if (options.webSearch) {
      var query = getLastUserText(messages);
      if (query) {
        var searchRes = performWebSearch(query);
        if (searchRes.success && searchRes.results.length > 0) {
          searchSources = searchRes.results;
          finalSystemPrompt = buildSearchContext(searchRes.results) + "\n\n" + finalSystemPrompt;
        }
      }
    }

    var res;
    switch (provider) {
      case 'gemini':       res = askGemini(messages, finalSystemPrompt, model, apiKey, options); break;
      case 'openrouter':   res = askOpenRouter(messages, finalSystemPrompt, model, apiKey, options); break;
      case 'groq':         res = askGroq(messages, finalSystemPrompt, model, apiKey, options); break;
      case 'huggingface':  res = askHuggingFace(messages, finalSystemPrompt, model, apiKey, options); break;
      case 'deepinfra':    res = askDeepInfra(messages, finalSystemPrompt, model, apiKey, options); break;
      case 'mistral':      res = askMistral(messages, finalSystemPrompt, model, apiKey, options); break;
      case 'cohere':       res = askCohere(messages, finalSystemPrompt, model, apiKey, options); break;
      case 'pollinations': res = askPollinations(messages, finalSystemPrompt, model, apiKey, options); break;
      case 'github':       res = askGithub(messages, finalSystemPrompt, model, apiKey, options); break;
      default: throw new Error("سرویس‌دهنده نامعتبر است.");
    }

    if (res && res.success) {
      if (searchSources) res.sources = searchSources;
      var inputText = (systemPrompt || '') + messages.map(function (m) { return m.text || ''; }).join(' ');
      res.tokenEstimate = estimateTokens(inputText) + estimateTokens(res.text || '');
    }
    return res;
  } catch (e) {
    return { success: false, error: e.toString() };
  }
}

/* ======================================================================
 *  ابزارهای کمکی مشترک
 * ====================================================================== */
function getLastUserText(messages) {
  for (var i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'user' && messages[i].text) return messages[i].text;
  }
  return '';
}

function composeMessageText(msg) {
  var t = msg.text || '';
  if (msg.fileText) {
    t += "\n\n--- محتوای فایل پیوست‌شده" + (msg.fileName ? (" (" + msg.fileName + ")") : "") + " ---\n" +
         msg.fileText + "\n--- پایان فایل ---";
  }
  return t;
}

function estimateTokens(text) {
  if (!text) return 0;
  var persianChars = (text.match(/[\u0600-\u06FF]/g) || []).length;
  var otherChars = text.length - persianChars;
  return Math.max(1, Math.ceil(persianChars / 2.5 + otherChars / 4));
}

function applyGenerationParams(payloadTarget, options, keyMap) {
  if (!options) return;
  if (typeof options.temperature !== 'undefined' && options.temperature !== '') {
    payloadTarget[keyMap.temperature] = parseFloat(options.temperature);
  }
  if (typeof options.maxTokens !== 'undefined' && options.maxTokens !== '') {
    payloadTarget[keyMap.maxTokens] = parseInt(options.maxTokens);
  }
  if (typeof options.topP !== 'undefined' && options.topP !== '') {
    payloadTarget[keyMap.topP] = parseFloat(options.topP);
  }
}
function performWebSearch(query) {
  try {
    var url = "https://html.duckduckgo.com/html/?q=" + encodeURIComponent(query);
    var response = UrlFetchApp.fetch(url, {
      muteHttpExceptions: true,
      followRedirects: true,
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36" }
    });
    if (response.getResponseCode() !== 200) {
      return { success: false, results: [], error: "کد پاسخ: " + response.getResponseCode() };
    }
    var html = response.getContentText();
    var results = [];
    var re = /<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?class="result__snippet"[^>]*>([\s\S]*?)<\/a>/g;
    var match;
    while ((match = re.exec(html)) !== null && results.length < 5) {
      var link = decodeDuckLink(match[1]);
      var title = stripTags(match[2]);
      var snippet = stripTags(match[3]);
      if (title) results.push({ title: title, link: link, snippet: snippet });
    }
    return { success: true, results: results };
  } catch (e) {
    return { success: false, results: [], error: e.toString() };
  }
}

function decodeDuckLink(href) {
  try {
    if (href.indexOf('duckduckgo.com/l/') > -1) {
      var m = href.match(/uddg=([^&]+)/);
      if (m) return decodeURIComponent(m[1]);
    }
    if (href.indexOf('//') === 0) return 'https:' + href;
    return href;
  } catch (e) {
    return href;
  }
}

function stripTags(str) {
  return String(str)
    .replace(/<[^>]*>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim();
}

function buildSearchContext(results) {
  var lines = ["نتایج جستجوی وب به‌روز درباره‌ی این پرسش (از آن برای پاسخ دقیق‌تر استفاده کن و در انتهای پاسخ به‌صورت فهرست کوتاه، منابع را ذکر کن):"];
  results.forEach(function (r, i) {
    lines.push((i + 1) + ". " + r.title + " — " + r.snippet + " | لینک: " + r.link);
  });
  return lines.join("\n");
}

/* ======================================================================
 *  تولید تصویر واقعی (Pollinations - رایگان، بدون کلید)
 * ====================================================================== */
function generateImage(messages, model) {
  try {
    var prompt = getLastUserText(messages);
    if (!prompt) return { success: false, error: "برای تولید تصویر، توضیح متنی وارد کنید." };
    var chosenModel = (model === 'turbo') ? 'turbo' : 'flux';
    var seed = Math.floor(Math.random() * 1000000);
    var imgUrl = "https://image.pollinations.ai/prompt/" + encodeURIComponent(prompt) +
      "?model=" + chosenModel + "&width=1024&height=1024&nologo=true&seed=" + seed;

    var check = UrlFetchApp.fetch(imgUrl, { muteHttpExceptions: true, followRedirects: true });
    if (check.getResponseCode() !== 200) {
      return { success: false, error: "سرویس تولید تصویر در حال حاضر پاسخ نمی‌دهد. کمی بعد دوباره تلاش کنید." };
    }
    var md = "![تصویر تولیدشده](" + imgUrl + ")";
    return { success: true, text: md, isImage: true };
  } catch (e) {
    return { success: false, error: e.toString() };
  }
}

/* ======================================================================
 *  استخراج متن از فایل‌های پیوستی (PDF / متنی)
 * ====================================================================== */
function extractFileText(base64Data, mimeType, filename) {
  try {
    var bytes = Utilities.base64Decode(base64Data);
    var blob = Utilities.newBlob(bytes, mimeType, filename);

    if (mimeType === 'application/pdf') {
      try {
        var resource = { title: filename, mimeType: MimeType.GOOGLE_DOCS };
        var file = Drive.Files.insert(resource, blob, { ocr: true, ocrLanguage: 'fa' });
        var doc = DocumentApp.openById(file.id);
        var text = doc.getBody().getText();
        Drive.Files.remove(file.id);
        return { success: true, text: text.substring(0, 15000) };
      } catch (driveErr) {
        return {
          success: false,
          error: "برای خواندن PDF باید سرویس پیشرفته Drive API را فعال کنید (در ادیتور Apps Script: Services + → Drive API). جزئیات خطا: " + driveErr.toString()
        };
      }
    } else {
      var text = blob.getDataAsString();
      return { success: true, text: text.substring(0, 15000) };
    }
  } catch (e) {
    return { success: false, error: e.toString() };
  }
}

/* ======================================================================
 *  دریافت لیست مدل‌ها
 * ====================================================================== */
function fetchModels(provider, apiKey) {
  try {
    if (!apiKey && provider !== 'pollinations') throw new Error("API Key وارد نشده است.");
    if (provider === 'gemini') {
      var url = "https://generativelanguage.googleapis.com/v1beta/models?key=" + apiKey;
      var response = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
      var json = JSON.parse(response.getContentText());
      if (response.getResponseCode() !== 200) throw new Error(json.error.message);
      var models = json.models
        .filter(function (m) { return m.supportedGenerationMethods.includes("generateContent"); })
        .map(function (m) { return { id: m.name.replace('models/', ''), name: m.displayName || m.name.replace('models/', '') }; });
      return { success: true, models: models };

    } else if (provider === 'openrouter') {
      var url = "https://openrouter.ai/api/v1/models";
      var options = { headers: { "Authorization": "Bearer " + apiKey }, muteHttpExceptions: true };
      var response = UrlFetchApp.fetch(url, options);
      var json = JSON.parse(response.getContentText());
      if (response.getResponseCode() !== 200) throw new Error(json.error && json.error.message || "خطا در دریافت مدل‌ها");
      if (!json.data || !Array.isArray(json.data)) throw new Error("فرمت پاسخ اوپن‌روتر نامعتبر است.");
      var models = json.data.map(function (m) {
        var isFree = m.pricing && (m.pricing.prompt === "0" || m.pricing.prompt === 0) && (m.pricing.completion === "0" || m.pricing.completion === 0);
        var displayName = m.name || m.id;
        if (isFree) displayName = "🆓 " + displayName;
        return { id: m.id, name: displayName };
      });
      return { success: true, models: models };

    } else if (provider === 'groq') {
      var url = "https://api.groq.com/openai/v1/models";
      var options = { headers: { "Authorization": "Bearer " + apiKey.trim() }, muteHttpExceptions: true };
      var response = UrlFetchApp.fetch(url, options);
      var rawText = response.getContentText();
      var json;
      try { json = JSON.parse(rawText); } catch (e) { throw new Error("خطای سرور Groq (فرمت نامعتبر): " + rawText); }
      if (response.getResponseCode() !== 200) throw new Error("خطای Groq: " + (json.error ? json.error.message : rawText));
      if (!json.data || !Array.isArray(json.data)) throw new Error("فرمت پاسخ نامعتبر است.");
      var models = json.data.filter(function (m) { return m.id; }).map(function (m) { return { id: m.id, name: "⚡ 🆓 " + m.id }; });
      return { success: true, models: models };

    } else if (provider === 'huggingface') {
      var url = "https://huggingface.co/api/models?pipeline_tag=text-generation&sort=trending&limit=40";
      var options = { muteHttpExceptions: true };
      if (apiKey) options.headers = { "Authorization": "Bearer " + apiKey.trim() };
      var response = UrlFetchApp.fetch(url, options);
      if (response.getResponseCode() !== 200) throw new Error("خطای دریافت مدل از Hugging Face: " + response.getContentText().substring(0, 50));
      var json = JSON.parse(response.getContentText());
      var models = json.map(function (m) { return { id: m.id, name: "🤗 " + m.id }; });
      return { success: true, models: models };

    } else if (provider === 'deepinfra') {
      var url = "https://api.deepinfra.com/v1/openai/models";
      var options = { headers: { "Authorization": "Bearer " + apiKey.trim() }, muteHttpExceptions: true };
      var response = UrlFetchApp.fetch(url, options);
      if (response.getResponseCode() !== 200) throw new Error("خطای دریافت مدل از DeepInfra");
      var json = JSON.parse(response.getContentText());
      var models = json.data.map(function (m) { return { id: m.id, name: "🧠 " + m.id }; });
      return { success: true, models: models };

    } else if (provider === 'mistral') {
      var url = "https://api.mistral.ai/v1/models";
      var options = { headers: { "Authorization": "Bearer " + apiKey.trim() }, muteHttpExceptions: true };
      var response = UrlFetchApp.fetch(url, options);
      if (response.getResponseCode() !== 200) throw new Error("خطای Mistral");
      var json = JSON.parse(response.getContentText());
      var models = json.data.map(function (m) { return { id: m.id, name: "💨 " + m.id }; });
      return { success: true, models: models };

    } else if (provider === 'cohere') {
      return { success: true, models: [
        { id: "command-r", name: "Command R" },
        { id: "command-r-plus", name: "Command R+" },
        { id: "command-light", name: "Command Light" }
      ] };

    } else if (provider === 'github') {
      return { success: true, models: [
        { id: "gpt-4o", name: "GPT-4o" },
        { id: "Mistral-large", name: "Mistral Large" },
        { id: "Meta-Llama-3-70B-Instruct", name: "Llama 3 70B" },
        { id: "Meta-Llama-3-8B-Instruct", name: "Llama 3 8B" },
        { id: "Cohere-command-r-plus", name: "Command R+" }
      ] };

    } else if (provider === 'pollinations') {
      return { success: true, models: [
        { id: "flux", name: "Flux (تولید تصویر)" },
        { id: "turbo", name: "Turbo (تولید تصویر)" }
      ] };
    }
  } catch (e) {
    return { success: false, error: e.toString() };
  }
}

/* ======================================================================
 *  سرویس‌دهنده‌ها
 * ====================================================================== */
function askGemini(messages, systemPrompt, model, apiKey, options) {
  var url = "https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent?key=" + apiKey;

  var contents = messages.map(function (msg) {
    var parts = [];
    var text = composeMessageText(msg);
    if (text) parts.push({ "text": text });
    if (msg.imageBase64 && msg.imageMime) {
      parts.push({ "inlineData": { "mime_type": msg.imageMime, "data": msg.imageBase64 } });
    }
    return { "role": msg.role === 'user' ? 'user' : 'model', "parts": parts };
  }).filter(function (c) { return c.parts.length > 0; });

  if (contents.length === 0) return { success: false, error: "هیچ داده‌ای برای ارسال وجود ندارد." };

  var payload = { "contents": contents };
  if (systemPrompt && systemPrompt.trim() !== '') {
    payload.systemInstruction = { "parts": [{ "text": systemPrompt }] };
  }

  payload.generationConfig = {};
  applyGenerationParams(payload.generationConfig, options, { temperature: 'temperature', maxTokens: 'maxOutputTokens', topP: 'topP' });

  payload.safetySettings = [
    { category: "HARM_CATEGORY_HARASSMENT", threshold: "BLOCK_NONE" },
    { category: "HARM_CATEGORY_HATE_SPEECH", threshold: "BLOCK_NONE" },
    { category: "HARM_CATEGORY_SEXUALLY_EXPLICIT", threshold: "BLOCK_NONE" },
    { category: "HARM_CATEGORY_DANGEROUS_CONTENT", threshold: "BLOCK_NONE" }
  ];

  var fetchOptions = { "method": "post", "contentType": "application/json", "payload": JSON.stringify(payload), "muteHttpExceptions": true };
  var response = UrlFetchApp.fetch(url, fetchOptions);
  var json = JSON.parse(response.getContentText());
  if (response.getResponseCode() !== 200) return { success: false, error: (json.error && json.error.message) || "خطا در اتصال به جمینای" };
  if (!json.candidates || !json.candidates.length) return { success: false, error: "پاسخی از جمینای دریافت نشد (احتمالا فیلتر ایمنی)." };
  return { success: true, text: json.candidates[0].content.parts.map(function(p){return p.text||'';}).join('') };
}

function askOpenRouter(messages, systemPrompt, model, apiKey, options) {
  var url = "https://openrouter.ai/api/v1/chat/completions";
  var apiMessages = [];
  if (systemPrompt && systemPrompt.trim() !== '') apiMessages.push({ "role": "system", "content": systemPrompt });

  messages.forEach(function (msg) {
    var text = composeMessageText(msg);
    var contentArray = [];
    if (text) contentArray.push({ "type": "text", "text": text });
    if (msg.imageBase64 && msg.imageMime) {
      contentArray.push({ "type": "image_url", "image_url": { "url": "data:" + msg.imageMime + ";base64," + msg.imageBase64 } });
    }
    apiMessages.push({
      "role": msg.role === 'user' ? 'user' : 'assistant',
      "content": contentArray.length === 1 && contentArray[0].type === 'text' ? contentArray[0].text : contentArray
    });
  });

  var payload = { "model": model, "messages": apiMessages };
  applyGenerationParams(payload, options, { temperature: 'temperature', maxTokens: 'max_tokens', topP: 'top_p' });
  payload.route = "fallback";

  var fetchOptions = {
    "method": "post", "contentType": "application/json",
    "headers": { "Authorization": "Bearer " + apiKey, "HTTP-Referer": "https://script.google.com/", "X-Title": "AI Router Pro" },
    "payload": JSON.stringify(payload), "muteHttpExceptions": true
  };

  var response = UrlFetchApp.fetch(url, fetchOptions);
  var json = JSON.parse(response.getContentText());
  if (response.getResponseCode() !== 200) return { success: false, error: (json.error && json.error.message) || "خطای نامشخص" };
  return { success: true, text: json.choices[0].message.content };
}

function askGroq(messages, systemPrompt, model, apiKey, options) {
  var url = "https://api.groq.com/openai/v1/chat/completions";
  var apiMessages = [];
  if (systemPrompt && systemPrompt.trim() !== '') apiMessages.push({ "role": "system", "content": systemPrompt });
  messages.forEach(function (msg) {
    apiMessages.push({ "role": msg.role === 'user' ? 'user' : 'assistant', "content": composeMessageText(msg) });
  });

  var payload = { "model": model, "messages": apiMessages };
  applyGenerationParams(payload, options, { temperature: 'temperature', maxTokens: 'max_tokens', topP: 'top_p' });

  var fetchOptions = {
    "method": "post", "contentType": "application/json",
    "headers": { "Authorization": "Bearer " + apiKey.trim() },
    "payload": JSON.stringify(payload), "muteHttpExceptions": true
  };
  var response = UrlFetchApp.fetch(url, fetchOptions);
  var json = JSON.parse(response.getContentText());
  if (response.getResponseCode() !== 200) return { success: false, error: (json.error && json.error.message) || "خطای Groq" };
  return { success: true, text: json.choices[0].message.content };
}

function askHuggingFace(messages, systemPrompt, model, apiKey, options) {
  var url = "https://api-inference.huggingface.co/models/" + model;
  var promptStr = "";
  if (systemPrompt) promptStr += "System: " + systemPrompt + "\n\n";
  for (var i = 0; i < messages.length; i++) {
    var roleName = messages[i].role === 'user' ? "User" : "Assistant";
    promptStr += roleName + ": " + composeMessageText(messages[i]) + "\n";
  }
  promptStr += "Assistant: ";

  var payload = { inputs: promptStr, parameters: { return_full_text: false, max_new_tokens: 1024 } };
  applyGenerationParams(payload.parameters, options, { temperature: 'temperature', maxTokens: 'max_new_tokens', topP: 'top_p' });

  var fetchOptions = {
    method: "post",
    headers: { "Authorization": "Bearer " + apiKey.trim(), "Content-Type": "application/json" },
    payload: JSON.stringify(payload), muteHttpExceptions: true
  };
  var response = UrlFetchApp.fetch(url, fetchOptions);
  var responseCode = response.getResponseCode();
  var json = JSON.parse(response.getContentText());
  if (responseCode !== 200) return { success: false, error: json.error || response.getContentText() };

  var text = "";
  if (Array.isArray(json) && json.length > 0 && json[0].generated_text) text = json[0].generated_text;
  else text = JSON.stringify(json);
  return { success: true, text: text };
}

function askDeepInfra(messages, systemPrompt, model, apiKey, options) {
  var url = "https://api.deepinfra.com/v1/openai/chat/completions";
  var formattedMessages = [];
  if (systemPrompt) formattedMessages.push({ role: "system", content: systemPrompt });
  for (var i = 0; i < messages.length; i++) {
    formattedMessages.push({ role: messages[i].role === 'user' ? 'user' : 'assistant', content: composeMessageText(messages[i]) });
  }

  var payload = { model: model, messages: formattedMessages };
  applyGenerationParams(payload, options, { temperature: 'temperature', maxTokens: 'max_tokens', topP: 'top_p' });

  var fetchOptions = {
    method: "post",
    headers: { "Authorization": "Bearer " + apiKey.trim(), "Content-Type": "application/json" },
    payload: JSON.stringify(payload), muteHttpExceptions: true
  };
  var response = UrlFetchApp.fetch(url, fetchOptions);
  var json = JSON.parse(response.getContentText());
  if (response.getResponseCode() !== 200) return { success: false, error: json.error ? json.error.message : response.getContentText() };
  return { success: true, text: json.choices[0].message.content };
}

function askMistral(messages, systemPrompt, model, apiKey, options) {
  var url = "https://api.mistral.ai/v1/chat/completions";
  var apiMessages = [];
  if (systemPrompt) apiMessages.push({ "role": "system", "content": systemPrompt });
  for (var i = 0; i < messages.length; i++) {
    apiMessages.push({ "role": messages[i].role === 'user' ? 'user' : 'assistant', "content": composeMessageText(messages[i]) });
  }
  var payload = { "model": model, "messages": apiMessages };
  applyGenerationParams(payload, options, { temperature: 'temperature', maxTokens: 'max_tokens', topP: 'top_p' });

  var fetchOptions = {
    method: "post", contentType: "application/json",
    headers: { "Authorization": "Bearer " + apiKey.trim() },
    payload: JSON.stringify(payload), muteHttpExceptions: true
  };
  var response = UrlFetchApp.fetch(url, fetchOptions);
  var json = JSON.parse(response.getContentText());
  if (response.getResponseCode() !== 200) return { success: false, error: (json.error && json.error.message) || "خطا از Mistral AI" };
  return { success: true, text: json.choices[0].message.content };
}

function askCohere(messages, systemPrompt, model, apiKey, options) {
  var url = "https://api.cohere.ai/v1/chat";
  var chatHistory = [];
  for (var i = 0; i < messages.length - 1; i++) {
    chatHistory.push({ "role": messages[i].role === 'user' ? 'USER' : 'CHATBOT', "message": composeMessageText(messages[i]) });
  }
  var payload = {
    "model": model,
    "message": composeMessageText(messages[messages.length - 1]),
    "chat_history": chatHistory
  };
  if (systemPrompt) payload.preamble = systemPrompt;
  applyGenerationParams(payload, options, { temperature: 'temperature', maxTokens: 'max_tokens', topP: 'p' });

  var fetchOptions = {
    method: "post", contentType: "application/json",
    headers: { "Authorization": "Bearer " + apiKey.trim() },
    payload: JSON.stringify(payload), muteHttpExceptions: true
  };
  var response = UrlFetchApp.fetch(url, fetchOptions);
  var json = JSON.parse(response.getContentText());
  if (response.getResponseCode() !== 200) return { success: false, error: json.message || "خطا از Cohere" };
  return { success: true, text: json.text };
}

function askGithub(messages, systemPrompt, model, apiKey, options) {
  var url = "https://models.inference.ai.azure.com/chat/completions";
  var apiMessages = [];
  if (systemPrompt) apiMessages.push({ "role": "system", "content": systemPrompt });
  for (var i = 0; i < messages.length; i++) {
    apiMessages.push({ "role": messages[i].role === 'user' ? 'user' : 'assistant', "content": composeMessageText(messages[i]) });
  }
  var payload = { "model": model, "messages": apiMessages };
  applyGenerationParams(payload, options, { temperature: 'temperature', maxTokens: 'max_tokens', topP: 'top_p' });

  var fetchOptions = {
    method: "post", contentType: "application/json",
    headers: { "Authorization": "Bearer " + apiKey.trim() },
    payload: JSON.stringify(payload), muteHttpExceptions: true
  };
  var response = UrlFetchApp.fetch(url, fetchOptions);
  var json = JSON.parse(response.getContentText());
  if (response.getResponseCode() !== 200) return { success: false, error: (json.error && json.error.message) || "خطا از GitHub Models" };
  return { success: true, text: json.choices[0].message.content };
}

function askPollinations(messages, systemPrompt, model, apiKey, options) {
  return generateImage(messages, model);
}

function throttleTTSRate_(providerKey, minIntervalMs) {
  var lock = LockService.getUserLock();
  var gotLock = false;
  try {
    gotLock = lock.tryLock(15000);
  } catch (e) {}

  try {
    var cache = CacheService.getUserCache();
    var cacheKey = "tts_last_request_" + providerKey;
    var now = Date.now();
    var lastStr = cache.get(cacheKey);
    var last = lastStr ? parseInt(lastStr, 10) : 0;
    var elapsed = now - last;

    if (elapsed < minIntervalMs) {
      Utilities.sleep(minIntervalMs - elapsed);
    }
    cache.put(cacheKey, String(Date.now()), 120);
  } catch (e) {
  } finally {
    if (gotLock) { try { lock.releaseLock(); } catch (e2) {} }
  }
}
function synthesizeSpeechChunkOnly(text, apiKey, keyIndex, voiceName, model) {
  try {
    if (!apiKey) return { success: false, error: "برای خواندن با Gemini، ابتدا کلید Gemini را در تنظیمات وارد کنید." };
    if (!text || !text.trim()) return { success: false, error: "متنی برای تبدیل به صوت وجود ندارد." };

    throttleTTSRate_("gemini_key_" + (keyIndex || 0), 15000); // حداقل ۱۵ ثانیه از آخرین استفاده‌ی همین کلید

    var chosenModel = model || "gemini-2.5-flash-preview-tts";
    var url = "https://generativelanguage.googleapis.com/v1beta/models/" + chosenModel + ":generateContent?key=" + apiKey;
    var payload = {
      contents: [{ role: "user", parts: [{ text: text }] }],
      generationConfig: {
        responseModalities: ["AUDIO"],
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voiceName || "Kore" } } }
      }
    };
    var fetchOptions = {
      method: "post", contentType: "application/json",
      payload: JSON.stringify(payload), muteHttpExceptions: true
    };

    var response;
    try {
      response = UrlFetchApp.fetch(url, fetchOptions);
    } catch (fetchErr) {
      return { success: false, error: "خطای شبکه در ارتباط با Gemini: " + fetchErr.toString() };
    }

    var code = response.getResponseCode();
    if (code === 200) {
      try {
        var json = JSON.parse(response.getContentText());
        var inline = json.candidates[0].content.parts[0].inlineData;
        return { success: true, pcmBase64: inline.data };
      } catch (e) {
        return { success: false, error: "پاسخ صوتی نامعتبر از Gemini دریافت شد." };
      }
    }

    var errJson = {};
    try { errJson = JSON.parse(response.getContentText()); } catch (e2) {}
    var errMsg = (errJson.error && errJson.error.message) || ("خطای سرویس صوتی Gemini (کد " + code + ")");
    return { success: false, error: errMsg, code: code };
  } catch (e) {
    return { success: false, error: e.toString() };
  }
}

function fetchGeminiTTSModels(apiKey) {
  try {
    if (!apiKey) throw new Error("کلید Gemini وارد نشده است.");
    var url = "https://generativelanguage.googleapis.com/v1beta/models?key=" + apiKey;
    var response = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
    var json = JSON.parse(response.getContentText());
    if (response.getResponseCode() !== 200) throw new Error(json.error.message);

    var models = json.models
      .filter(function (m) {
        return m.supportedGenerationMethods && m.supportedGenerationMethods.indexOf("generateContent") !== -1 &&
          m.name.toLowerCase().indexOf("tts") !== -1;
      })
      .map(function (m) {
        var id = m.name.replace("models/", "");
        return { id: id, name: m.displayName || id };
      });
    return { success: true, models: models };
  } catch (e) {
    return { success: false, error: e.toString() };
  }
}

function fetchGeminiTTSVoices() {
  var voices = [
    "Kore", "Puck", "Zephyr", "Charon", "Fenrir", "Leda", "Orus", "Aoede", "Callirrhoe", "Autonoe",
    "Enceladus", "Iapetus", "Umbriel", "Algieba", "Despina", "Erinome", "Algenib", "Rasalgethi", "Laomedeia",
    "Achernar", "Alnilam", "Schedar", "Gacrux", "Pulcherrima", "Achird", "Zubenelgenubi", "Vindemiatrix",
    "Sadachbia", "Sadaltager", "Sulafat"
  ];
  return {
    success: true,
    models: voices.map(function (v) { return { id: v, name: v }; })
  };
}


function sanitizeAzureRegion_(region) {
  return String(region || "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\..*$/, "");
}

function fetchAzureVoices(apiKey, region) {
  try {
    if (!apiKey) throw new Error("کلید Azure Speech وارد نشده است.");
    var cleanRegion = sanitizeAzureRegion_(region);
    if (!cleanRegion) throw new Error("منطقه (Region) سرویس Azure Speech وارد نشده است.");

    var url = "https://" + cleanRegion + ".tts.speech.microsoft.com/cognitiveservices/voices/list";
    var response = UrlFetchApp.fetch(url, {
      headers: { "Ocp-Apim-Subscription-Key": apiKey },
      muteHttpExceptions: true
    });
    if (response.getResponseCode() !== 200) {
      throw new Error("خطای دریافت لیست صداهای Azure (کد " + response.getResponseCode() + "). کلید یا منطقه را بررسی کنید.");
    }

    var voices = JSON.parse(response.getContentText());
    var fa = [], others = [];
    voices.forEach(function (v) {
      var genderFa = v.Gender === "Female" ? "زن" : (v.Gender === "Male" ? "مرد" : "");
      var label = (v.LocalName || v.DisplayName || v.ShortName) + " — " + (v.LocaleName || v.Locale) + (genderFa ? " (" + genderFa + ")" : "");
      var item = { id: v.ShortName, name: label };
      if (v.Locale && v.Locale.indexOf("fa-") === 0) fa.push(item); else others.push(item);
    });
    return { success: true, models: fa.concat(others) };
  } catch (e) {
    return { success: false, error: e.toString() };
  }
}

function synthesizeSpeechAzureChunk_(text, apiKey, region, voiceName, keyIndex) {
  throttleTTSRate_("azure_key_" + (keyIndex || 0), 1200); // فاصله‌ی امن per-key بین درخواست‌های پیاپی همون کلید

  var voice = voiceName || "fa-IR-DilaraNeural";
  var locale = voice.split("-").slice(0, 2).join("-"); 
  var url = "https://" + region + ".tts.speech.microsoft.com/cognitiveservices/v1";
  var ssml = '<speak version="1.0" xml:lang="' + locale + '"><voice name="' + voice + '">' +
    escapeXml_(text) + "</voice></speak>";

  var fetchOptions = {
    method: "post",
    headers: {
      "Ocp-Apim-Subscription-Key": apiKey,
      "X-Microsoft-OutputFormat": "raw-24khz-16bit-mono-pcm"
    },
    contentType: "application/ssml+xml",
    payload: ssml,
    muteHttpExceptions: true
  };

  var maxRetries = 3;
  for (var attempt = 0; attempt <= maxRetries; attempt++) {
    var response;
    try {
      response = UrlFetchApp.fetch(url, fetchOptions);
    } catch (fetchErr) {
      if (attempt < maxRetries) { Utilities.sleep(2000); continue; }
      return { success: false, error: "خطای شبکه در ارتباط با Azure Speech: " + fetchErr.toString() };
    }
    var code = response.getResponseCode();

    if (code === 200) {
      return { success: true, pcmBytes: response.getContent() };
    }

    if ((code === 429 || code === 503) && attempt < maxRetries) {
      Utilities.sleep(1500 * (attempt + 1));
      continue;
    }

    var errMsg = "خطای سرویس Azure Speech (کد " + code + ")";
    if (code === 401) errMsg = "کلید Azure Speech نامعتبر است.";
    if (code === 400) errMsg = "درخواست نامعتبر برای Azure Speech (احتمالا نام صدا اشتباه است).";
    try {
      var errText = response.getContentText();
      if (errText) errMsg += ": " + errText.substring(0, 200);
    } catch (e2) {}
    return { success: false, error: errMsg };
  }
  return { success: false, error: "تولید صدا با Azure پس از چند تلاش ناموفق بود." };
}

function synthesizeSpeechAzureChunkOnly(text, apiKey, region, voiceName, keyIndex) {
  try {
    if (!apiKey) return { success: false, error: "برای خواندن با Azure، ابتدا کلید Azure Speech را در تنظیمات وارد کنید." };
    var cleanRegion = sanitizeAzureRegion_(region);
    if (!cleanRegion) return { success: false, error: "منطقه (Region) سرویس Azure Speech مشخص نشده است." };
    if (!text || !text.trim()) return { success: false, error: "متنی برای تبدیل به صوت وجود ندارد." };
    var result = synthesizeSpeechAzureChunk_(text, apiKey, cleanRegion, voiceName, keyIndex);
    if (!result.success) return result;
    return { success: true, pcmBase64: Utilities.base64Encode(result.pcmBytes) };
  } catch (e) {
    return { success: false, error: e.toString() };
  }
}

function escapeXml_(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/* ======================================================================
 *  تنظیمات دائمی (کلیدهای API)
 * ====================================================================== */
function saveSettingsToCloud(settings) {
  var props = PropertiesService.getUserProperties();
  try {
    props.setProperties(settings);
    return { success: true };
  } catch (e) {
    return { success: false, error: "ذخیره‌سازی کلیدها ناموفق بود: " + e.toString() };
  }
}

function loadSettingsFromCloud() {
  var props = PropertiesService.getUserProperties();
  return props.getProperties();
}
