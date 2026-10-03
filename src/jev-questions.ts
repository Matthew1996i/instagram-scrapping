// Stable keys allow the same dimensions to be compared across profiles and collection dates.
const choice = (instructions: string, criteria: Record<string, string>) => ({ type: 'choice', instructions, criteria });
const score = (instructions: string, criteria: string[]) => ({ type: 'score', instructions, criteria });
const noul = (instructions: string) => ({ type: 'noul', instructions });

export const JEV_ANALYSIS_VERSION = 2;
export const JEV_QUESTIONS = {
  niche: choice('Choose the principal subject of the profile. Base it on bio and repeated post themes; use unclear if evidence conflicts.', {
    health: 'Healthcare, medical procedures or patient care', beauty: 'Beauty, cosmetics or aesthetics without a medical focus',
    fitness: 'Exercise and physical conditioning', food: 'Food, cooking and gastronomy', travel: 'Travel and tourism',
    business: 'Business, finance and marketing', education: 'Academic or practical education outside another listed niche',
    technology: 'Technology and software', entertainment: 'Comedy, arts, events and entertainment',
    fashion: 'Clothing and fashion', lifestyle: 'General lifestyle', news: 'Journalism or news',
    other: 'A clear niche not listed', unclear: 'No reliable principal subject',
  }),
  subniche: choice('Choose the most specific recurring subject supported by the evidence.', {
    surgery: 'Surgical procedures and results', dermatology: 'Skin health and dermatology',
    dentistry: 'Dental health', nonSurgicalAesthetics: 'Non-surgical aesthetic procedures',
    preventiveHealth: 'Prevention and general health', nutrition: 'Diet and nutrition',
    strengthTraining: 'Strength training', marketing: 'Marketing', entrepreneurship: 'Entrepreneurship',
    software: 'Software and digital products', fashionStyle: 'Personal style and fashion',
    travelTips: 'Travel guidance', foodRecipes: 'Recipes and cooking', generalEducation: 'General education',
    other: 'A clear subtopic not listed', unclear: 'Insufficient evidence',
  }),
  accountType: choice('Who appears to operate the account? Use only explicit evidence such as the bio, account name and captions.', {
    individualProfessional: 'A professional speaking for their own practice', clinic: 'A clinic or healthcare organization',
    company: 'A commercial brand or company', creator: 'An individual content creator',
    newsOutlet: 'A media outlet', community: 'A community or nonprofit group',
    other: 'Another identifiable account type', unclear: 'Operator not clear',
  }),
  audience: choice('Who is directly addressed by the recurring captions and calls to action?', {
    patients: 'Current or prospective patients', consumers: 'General consumers', professionals: 'Specialists or peers',
    businesses: 'Business customers', local: 'People in a named local community',
    creators: 'Content creators', mixed: 'Multiple audiences', unclear: 'Cannot determine from text',
  }),
  language: choice('Choose the principal language used in the captions.', {
    ptBR: 'Brazilian Portuguese', ptPT: 'European Portuguese', en: 'English', es: 'Spanish',
    other: 'Another language', mixed: 'Several languages', unclear: 'Not enough readable text',
  }),
  geographicFocus: choice('Choose the geographic scope explicitly promoted in the profile text.', {
    local: 'A city or metro area', regional: 'A state or region', national: 'One country',
    international: 'Multiple countries or worldwide', unclear: 'No clear location focus',
  }),
  primaryGoal: choice('What is the dominant purpose of the published content?', {
    educate: 'Teach or explain', generateLeads: 'Attract bookings, inquiries or leads', sell: 'Sell a product directly',
    showcaseResults: 'Show work, results or portfolio', entertain: 'Entertain', community: 'Build community',
    inform: 'Report news or updates', mixed: 'Several purposes with no dominant one', unclear: 'Cannot determine',
  }),
  tone: choice('Choose the dominant communication tone of the captions.', {
    educational: 'Explanatory and didactic', promotional: 'Sales-oriented', personal: 'Personal and conversational',
    clinical: 'Clinical or technical', inspirational: 'Motivational or aspirational', humorous: 'Humorous',
    news: 'News-like', mixed: 'Mixed tones', unclear: 'Cannot determine',
  }),
  callToAction: choice('Which call to action appears most often in the evidence?', {
    book: 'Book an appointment or consultation', message: 'Send a direct message',
    comment: 'Comment on the post', share: 'Share or save content', follow: 'Follow the account',
    visitLink: 'Visit a link or website', buy: 'Buy a product', none: 'No clear call to action',
  }),
  commercialIntent: score('How strongly does the account use content to promote a paid product or service?', [
    'No commercial evidence', 'Occasional promotion', 'Education and promotion mixed', 'Mainly promotional',
  ]),
  educationalValue: score('How much concrete and useful explanation do the captions provide?', [
    'No useful explanation', 'Brief generic advice', 'Some concrete explanation', 'Detailed actionable explanation',
  ]),
  evidenceQuality: score('How much reliable evidence is present to support this account classification?', [
    'Only a name or a few words', 'A short bio or sparse captions', 'Several informative posts',
    'A broad and consistent sample of informative posts',
  ]),
  collaborationFit: score('How clearly does this account have a defined topic and audience for a relevant collaboration?', [
    'Insufficient evidence', 'Weak topical fit', 'Moderate topical fit', 'Strong and specific topical fit',
  ]),
  explainsProcess: noul('Do captions repeatedly explain how a product, treatment or process works?'),
  showsResults: noul('Do captions repeatedly describe outcomes, results or before/after cases?'),
  usesTestimonials: noul('Are testimonials or first-person customer/patient experiences present in the supplied text?'),
  mentionsCredentials: noul('Are professional qualifications, certifications or registration numbers explicitly stated?'),
  discussesRisk: noul('Are risks, limitations or realistic expectations explicitly discussed?'),
  requestsEngagement: noul('Do captions explicitly ask readers to comment, save, share or follow?'),
  offersAppointments: noul('Does the text explicitly offer appointments, consultations or bookings?'),
} as const;
