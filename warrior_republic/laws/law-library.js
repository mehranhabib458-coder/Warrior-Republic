window.LAW_LIBRARY = [
  {
    id:'WRC-LAW-005', titleNumber:4, title:'Warrior District Court Act, Revision II',
    citation:'WRC-LAW-005', date:'2026-12-14', status:'Enacted Law — Revision II',
    sectionRange:'Chs. 09–13, §§ 4.09.33–4.13.56', lawNo:'WRC-LAW-005',
    textUrl:'./laws/text/Title_4_Warrior_District_Court_Act.txt',
    sourceUrl:'./laws/Title_4_Warrior_District_Court_Act.docx',
    pdfUrl:'./laws/Title_4_Warrior_District_Court_Act.pdf'
  },
  {
    id:'WRC-LAW-006', titleNumber:4, title:'Warrior Appeal Court Act',
    citation:'WRC-LAW-006', date:'2026-12-12', status:'Enacted Law — user-confirmed passed',
    sectionRange:'Chs. 14–18, §§ 4.14.57–4.18.79', lawNo:'WRC-LAW-006',
    textUrl:'./laws/text/Title_4_Warrior_Appeal_Court_Act.txt',
    sourceUrl:'./laws/Title_4_Warrior_Appeal_Court_Act.docx',
    pdfUrl:'./laws/Title_4_Warrior_Appeal_Court_Act.pdf'
  },
  {
    id:'WRC-LAW-004', titleNumber:4, title:'Judiciary Act of December 2026',
    citation:'WRC-LAW-004', date:'2026-12-12', status:'Passed & signed — official record unverified',
    sectionRange:'Chs. 01–08, §§ 4.01.01–4.08.32', lawNo:'WRC-LAW-004',
    textUrl:'./laws/text/Title_4_Judiciary_Act_of_December_2026.txt',
    sourceUrl:'./laws/Title_4_Judiciary_Act_of_December_2026.docx',
    pdfUrl:'./laws/Title_4_Judiciary_Act_of_December_2026.pdf'
  },
  {
    id:'WRC-LAW-002', titleNumber:5, title:'Website and Technology Act',
    citation:'WRC-LAW-002', date:'2026-12-12', status:'Enacted Law',
    sectionRange:'Chs. 01–03, §§ 5.01.01–5.03.14', lawNo:'WRC-LAW-002',
    textUrl:'./laws/text/Title_5_Website_and_Technology_Act.txt',
    sourceUrl:'./laws/Title_5_Website_and_Technology_Act.docx',
    pdfUrl:'./laws/Title_5_Website_and_Technology_Act.pdf'
  },
  {
    id:'WRC-LAW-003', titleNumber:5, title:'Development and Security Act',
    citation:'WRC-LAW-003', date:'2026-12-12', status:'Enacted Law',
    sectionRange:'Chs. 04–08, §§ 5.04.15–5.08.30', lawNo:'WRC-LAW-003',
    textUrl:'./laws/text/Title_5_Development_and_Security_Act.txt',
    sourceUrl:'./laws/Title_5_Development_and_Security_Act.docx',
    pdfUrl:'./laws/Title_5_Development_and_Security_Act.pdf'
  },
  {
    id:'WRC-LAW-001', titleNumber:6, title:'Warrior Scholar Act',
    citation:'WRC-LAW-001', date:'2026-12-12', status:'Ordinary Blueprint — recorded passed and signed',
    sectionRange:'§§ 6.01.01–6.04.10', lawNo:'WRC-LAW-001',
    versionRole:'historical', current:false, supersededBy:'TITLE6-ACT-II-PENDING',
    textUrl:'./laws/text/Title_6_Warrior_Scholar_Act.txt',
    sourceUrl:'./laws/Title_6_Warrior_Scholar_Act.docx',
    pdfUrl:'./laws/Title_6_Warrior_Scholar_Act.pdf'
  },
  {
    id:'TITLE6-ACT-II-PENDING', titleNumber:6, title:'Warrior Scholar Act II',
    citation:'WRC 6 · Act II', date:'2026-12-19',
    status:'Amending & succeeding Act I — presidential signature recorded; Assembly, Senate, and court clearance pending',
    sectionRange:'§§ 6.01.01–6.05.14', lawNo:'Law number pending operator assignment',
    versionRole:'current-succeeding', current:true, supersedes:'WRC-LAW-001',
    textUrl:'./laws/text/Title_6_Warrior_Scholar_Act_II.txt',
    sourceUrl:'./laws/Title_6_Warrior_Scholar_Act_II.docx',
    pdfUrl:'./laws/Title_6_Warrior_Scholar_Act_II.pdf'
  }
];

window.LAW_LIBRARY_TITLES = {
  1:{name:'Title document not supplied', note:'No official source document for Title 1 was included.'},
  2:{name:'Title document not supplied', note:'No official source document for Title 2 was included.'},
  3:{name:'Title document not supplied', note:'No official source document for Title 3 was included.'},
  4:{name:'Judiciary', note:'Includes the Judiciary, District Court, and Appeal Court Acts supplied in the source folder.'},
  5:{name:'Development, Security, and Technology', note:'Includes the Website and Technology and Development and Security Acts supplied in the source folder.'},
  6:{name:'Warrior Scholar Blueprints', note:'Includes Act I and the amending, succeeding Warrior Scholar Act II. Act II remains pending Assembly, Senate, and court clearance.'}
};

const lawTextCache = new Map();

window.getLawText = async function(law) {
  if(lawTextCache.has(law.id)) return lawTextCache.get(law.id);
  const response = await fetch(law.textUrl);
  if(!response.ok) throw new Error('The supplied law text could not be loaded.');
  const text = await response.text();
  lawTextCache.set(law.id,text);
  return text;
};

window.parseLawText = function(law, rawText) {
  const lines = String(rawText || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const chapters = [];
  let chapter = null;
  let section = null;
  let pendingChapterTitle = false;

  lines.forEach(line => {
    const chapterMatch = line.match(/^CHAPTER\s+([A-Z0-9]+)\s*:?\s*(.*)$/i);
    if(chapterMatch) {
      const number = chapterMatch[1].trim();
      const existing = chapters.find(item => item.number === number);
      chapter = existing || {
        id:`${law.id}-chapter-${chapters.length+1}`,
        number,
        title:'',
        sections:[]
      };
      if(!existing) chapters.push(chapter);
      if(chapterMatch[2].trim()) chapter.title = chapterMatch[2].trim();
      section = null;
      pendingChapterTitle = !chapter.title;
      return;
    }

    if(pendingChapterTitle && chapter) {
      chapter.title = line;
      pendingChapterTitle = false;
      return;
    }

    const sectionMatch = line.match(/^§\s*([0-9]+\.[0-9]+\.[0-9]+)\s+(.+)$/);
    if(sectionMatch) {
      pendingChapterTitle = false;
      const rest = sectionMatch[2];
      const titleEnd = rest.indexOf('.');
      const title = titleEnd >= 0 ? rest.slice(0,titleEnd).trim() : rest.trim();
      const firstText = titleEnd >= 0 ? rest.slice(titleEnd+1).trim() : '';
      const existingSection = chapter
        ? chapter.sections.find(item => item.number === sectionMatch[1])
        : null;
      section = existingSection || {
        number:sectionMatch[1],
        title:title,
        paragraphs:[]
      };
      if(firstText) section.paragraphs.push(firstText);
      if(existingSection) section.title = title || section.title;
      if(chapter && !existingSection) chapter.sections.push(section);
      return;
    }

    if(section) section.paragraphs.push(line);
  });

  return chapters;
};
