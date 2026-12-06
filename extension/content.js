function capturePage() {
  const MOODLE_ORIGIN = 'https://ugvle.ucsc.cmb.ac.lk';
  const now = Date.now();
  const pageUrl = location.href;
  const courseName = findCourseName();
  const courses = extractCourses();
  const events = extractEvents(courseName);
  const announcements = extractAnnouncements(courseName);

  if (courses.length || events.length || announcements.length) {
    chrome.runtime.sendMessage({
      type: 'UGVLE_CAPTURE',
      capture: {pageUrl, capturedAt: now, courses, events, announcements}
    });
  }

  function extractCourses() {
    const result = [];
    for (const link of document.querySelectorAll('a[href*="/course/view.php"],a[href*="course/view.php"]')) {
      const name = clean(link.innerText || link.getAttribute('aria-label'));
      const url = safeMoodleUrl(link.href);
      if (!name || !url) continue;
      result.push({key:`course:${url}`, external_id:url, name:name.slice(0,180), url});
    }
    return unique(result, item => item.key);
  }

  function extractEvents(course) {
    const result = [];
    const candidates = document.querySelectorAll([
      'a[href*="/mod/assign/"],a[href*="/mod/quiz/"],a[href*="/calendar/event.php"],',
      'a[href*="mod/assign/"],a[href*="mod/quiz/"],a[href*="calendar/event.php"]'
    ].join(''));
    for (const link of candidates) {
      const url = safeMoodleUrl(link.href);
      const title = clean(link.innerText || link.getAttribute('aria-label'));
      if (!url || !title) continue;
      const context = ancestorText(link);
      const dueAt = findDate(link, context);
      if (!dueAt) continue;
      const kind = /\/mod\/assign\//i.test(url) ? 'assignment' : /\/mod\/quiz\//i.test(url) ? 'quiz' : 'moodle_event';
      result.push({
        key:`event:${url}:${dueAt}`, external_id:url, title:title.slice(0,180), course,
        kind, due_at:Math.floor(dueAt/1000), url, description:context.slice(0,1200)
      });
    }
    if (!result.length && /\/mod\/(assign|quiz)\//i.test(location.pathname)) {
      const title = clean(document.querySelector('h1,h2')?.innerText || document.title);
      const text = clean(document.body?.innerText || '');
      const dueAt = findDate(document.body, text);
      if (title && dueAt) {
        const url = safeMoodleUrl(pageUrl);
        const kind = /\/mod\/assign\//i.test(location.pathname) ? 'assignment' : 'quiz';
        result.push({key:`event:${url}:${dueAt}`,external_id:url,title:title.slice(0,180),course,kind,
          due_at:Math.floor(dueAt/1000),url,description:text.slice(0,1200)});
      }
    }
    return unique(result, item => item.key);
  }

  function extractAnnouncements(course) {
    const result = [];
    const posts = document.querySelectorAll('.forumpost,[data-region="post"],.forum-post-container,article.discussion');
    for (const post of posts) {
      const subjectNode = post.querySelector('.subject,h3,h4,[data-region="post-header"]');
      const bodyNode = post.querySelector('.posting,.post-content,[data-region="post-content"],.content');
      const subject = clean(subjectNode?.innerText || '');
      const message = clean(bodyNode?.innerText || post.innerText || '');
      if (!subject || !message) continue;
      const link = post.querySelector('a[href*="discuss.php"],a[href*="view.php"]');
      const url = safeMoodleUrl(link?.href || pageUrl);
      const postedAt = findDate(post, clean(post.innerText)) || now;
      const key = `announcement:${url}:${subject}`;
      result.push({key, external_id:key, subject:subject.slice(0,240), course,
        message:message.slice(0,2000), posted_at:Math.floor(postedAt/1000), url});
    }
    return unique(result, item => item.key);
  }

  function findCourseName() {
    const crumb = [...document.querySelectorAll('.breadcrumb a,.breadcrumb-item a,[aria-label="breadcrumb"] a')]
      .map(node => clean(node.innerText)).filter(Boolean);
    const heading = clean(document.querySelector('h1,h2')?.innerText || '');
    return (crumb.at(-1) || heading || '').slice(0,180);
  }

  function ancestorText(node) {
    let current = node;
    for (let depth=0; current && depth<5; depth++, current=current.parentElement) {
      const text = clean(current.innerText || '');
      if (text.length > 15 && text.length < 3000) return text;
    }
    return '';
  }

  function findDate(node, text) {
    const timeNode = node?.closest?.('li,article,tr,.activity,.event,.course-event')?.querySelector('time[datetime],time,[data-timestamp]')
      || node?.parentElement?.querySelector('time[datetime],time,[data-timestamp]')
      || node?.querySelector?.('time[datetime],time,[data-timestamp]');
    if (timeNode) {
      const raw = timeNode.getAttribute('datetime') || timeNode.getAttribute('data-timestamp') || timeNode.innerText;
      const parsed = parseDate(raw);
      if (parsed) return parsed;
    }
    const textMatch = String(text || '').match(/(?:due|deadline|closes|until|date)\s*:?\s*([^\n]{4,90})/i);
    if (textMatch) {
      const parsed = parseDate(textMatch[1]);
      if (parsed) return parsed;
    }
    const dateMatch = String(text || '').match(/\b(?:\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4}|[A-Za-z]{3,9}\s+\d{1,2},?\s+\d{4}|\d{4}-\d{2}-\d{2}(?:[T ][0-9:.+-]+Z?)?)\b/);
    return dateMatch ? parseDate(dateMatch[0]) : 0;
  }

  function parseDate(raw) {
    if (!raw) return 0;
    if (/^\d{9,13}$/.test(String(raw).trim())) {
      const number = Number(raw);
      return number < 100000000000 ? number*1000 : number;
    }
    const parsed = Date.parse(String(raw).replace(/^(Due|Deadline|Closes|Until|Date)\s*:?\s*/i,''));
    return Number.isFinite(parsed) && parsed > Date.now()-86400000 ? parsed : 0;
  }

  function safeMoodleUrl(value) {
    try { const url = new URL(value, MOODLE_ORIGIN); return url.origin === MOODLE_ORIGIN ? url.href : ''; }
    catch { return ''; }
  }
  function clean(value) { return String(value || '').replace(/\s+/g,' ').trim(); }
  function unique(items, keyFn) { return [...new Map(items.map(item => [keyFn(item),item])).values()]; }
}

capturePage();
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'UGVLE_CAPTURE_NOW') {
    capturePage();
    sendResponse({ok:true});
  }
});
