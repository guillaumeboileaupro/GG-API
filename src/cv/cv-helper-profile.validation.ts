import {
  CvHelperValidationError,
  CvProfile,
  CvProfileContact,
  CvProfileEducation,
  CvProfileExperience,
  CvProfileIdentity,
  CvProfileProject,
  CvProfilePublication,
  CvProfileSkills,
  CvProfileThesis
} from './dto/cv-helper-profile.dto';

const DATE_PATTERN = /^\d{4}(?:-\d{2})?(?:-\d{2})?$/;
const MAX_STRING = 4000;

type CvInputValue =
  | string
  | number
  | boolean
  | null
  | undefined
  | { [key: string]: CvInputValue }
  | CvInputValue[]
  | object;
type CvInputRecord = Record<string, CvInputValue>;

const asString = (value: CvInputValue): string =>
  String(value ?? '')
    .replace(/\u0000/g, '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const asOptionalString = (value: CvInputValue): string | undefined => {
  const out = asString(value);
  return out || undefined;
};

const asStringArray = (value: CvInputValue): string[] => {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => asString(item))
    .filter(Boolean);
};

const isRecord = (value: CvInputValue): value is CvInputRecord =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const isValidDate = (value: CvInputValue): boolean => {
  const str = asString(value);
  if (!str) return false;
  if (!DATE_PATTERN.test(str)) return false;
  const [yearStr, monthStr, dayStr] = str.split('-');
  const year = Number(yearStr);
  if (Number.isNaN(year) || year < 1900 || year > 2100) return false;
  if (!monthStr) return true;
  const month = Number(monthStr);
  if (Number.isNaN(month) || month < 1 || month > 12) return false;
  if (!dayStr) return true;
  const day = Number(dayStr);
  if (Number.isNaN(day) || day < 1 || day > 31) return false;
  return true;
};

const isNullableDate = (value: CvInputValue): boolean => value === null || value === undefined || isValidDate(value);

const pushIfTooLong = (errors: CvHelperValidationError[], path: string, value: string | undefined): void => {
  if (value && value.length > MAX_STRING) {
    errors.push({ path, message: `Maximum length is ${MAX_STRING} characters` });
  }
};

export const createEmptyCvProfile = (): CvProfile => ({
  identity: {
    fullName: '',
    title: '',
    location: '',
    summary: '',
    photoUrl: undefined,
    email: undefined,
    phone: undefined,
    links: {}
  },
  education: [],
  experience: [],
  skills: {
    languages: [],
    programming: [],
    tools: []
  },
  projects: [],
  publications: [],
  theses: [],
  interests: [],
  contact: {
    publicEmail: undefined,
    contactFormEnabled: true
  }
});

const sanitizeIdentity = (value: CvInputValue): CvProfileIdentity => {
  const src = isRecord(value) ? value : {};
  const linksRaw = isRecord(src.links) ? src.links : {};
  return {
    fullName: asString(src.fullName),
    title: asString(src.title),
    location: asString(src.location),
    summary: asString(src.summary),
    photoUrl: asOptionalString(src.photoUrl),
    email: asOptionalString(src.email),
    phone: asOptionalString(src.phone),
    links: {
      github: asOptionalString(linksRaw.github),
      linkedin: asOptionalString(linksRaw.linkedin),
      researchgate: asOptionalString(linksRaw.researchgate),
      orcid: asOptionalString(linksRaw.orcid),
      hal: asOptionalString(linksRaw.hal),
      theses: asOptionalString(linksRaw.theses)
    }
  };
};

const sanitizeEducation = (value: CvInputValue): CvProfileEducation[] => {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item) => isRecord(item))
    .map((item) => ({
      school: asString(item.school),
      degree: asString(item.degree),
      field: asString(item.field),
      startDate: asString(item.startDate),
      endDate: item.endDate === null ? null : asOptionalString(item.endDate) || null,
      location: asString(item.location),
      description: asOptionalString(item.description),
      logoKey: asOptionalString(item.logoKey)
    }));
};

const sanitizeExperience = (value: CvInputValue): CvProfileExperience[] => {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item) => isRecord(item))
    .map((item) => ({
      company: asString(item.company),
      role: asString(item.role),
      startDate: asString(item.startDate),
      endDate: item.endDate === null ? null : asOptionalString(item.endDate) || null,
      location: asString(item.location),
      bullets: asStringArray(item.bullets),
      description: asOptionalString(item.description),
      logoKey: asOptionalString(item.logoKey)
    }));
};

const sanitizeSkills = (value: CvInputValue): CvProfileSkills => {
  const src = isRecord(value) ? value : {};
  return {
    languages: asStringArray(src.languages),
    programming: asStringArray(src.programming),
    tools: asStringArray(src.tools)
  };
};

const sanitizeProjects = (value: CvInputValue): CvProfileProject[] => {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item) => isRecord(item))
    .map((item) => ({
      name: asString(item.name),
      description: asOptionalString(item.description),
      url: asOptionalString(item.url),
      technologies: asStringArray(item.technologies),
      startDate: asOptionalString(item.startDate),
      endDate: item.endDate === null ? null : asOptionalString(item.endDate)
    }));
};

const sanitizePublications = (value: CvInputValue): CvProfilePublication[] => {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item) => isRecord(item))
    .map((item) => ({
      title: asString(item.title),
      authors: asStringArray(item.authors),
      venue: asOptionalString(item.venue),
      year: asOptionalString(item.year),
      url: asOptionalString(item.url),
      doi: asOptionalString(item.doi)
    }));
};

const sanitizeTheses = (value: CvInputValue): CvProfileThesis[] => {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item) => isRecord(item))
    .map((item) => ({
      title: asString(item.title),
      institution: asOptionalString(item.institution),
      year: asOptionalString(item.year),
      url: asOptionalString(item.url),
      thesisId: asOptionalString(item.thesisId),
      summary: asOptionalString(item.summary)
    }));
};

const sanitizeContact = (value: CvInputValue): CvProfileContact => {
  const src = isRecord(value) ? value : {};
  return {
    publicEmail: asOptionalString(src.publicEmail),
    contactFormEnabled: src.contactFormEnabled === undefined ? true : Boolean(src.contactFormEnabled)
  };
};

export const sanitizeCvHelperProfile = (value: CvInputValue): CvProfile => {
  const src = isRecord(value) ? value : {};
  return {
    identity: sanitizeIdentity(src.identity),
    education: sanitizeEducation(src.education),
    experience: sanitizeExperience(src.experience),
    skills: sanitizeSkills(src.skills),
    projects: sanitizeProjects(src.projects),
    publications: sanitizePublications(src.publications),
    theses: sanitizeTheses(src.theses),
    interests: asStringArray(src.interests),
    contact: sanitizeContact(src.contact)
  };
};

const validateUrlIfDefined = (errors: CvHelperValidationError[], path: string, value: string | undefined): void => {
  if (!value) return;
  if (!/^https?:\/\//i.test(value)) {
    errors.push({ path, message: 'Expected an absolute URL starting with http:// or https://' });
  }
};

const validateEmailIfDefined = (errors: CvHelperValidationError[], path: string, value: string | undefined): void => {
  if (!value) return;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
    errors.push({ path, message: 'Invalid email format' });
  }
};

export const validateCvHelperProfile = (value: CvInputValue): CvHelperValidationError[] => {
  const profile = sanitizeCvHelperProfile(value);
  const errors: CvHelperValidationError[] = [];

  if (!profile.identity.fullName) {
    errors.push({ path: 'identity.fullName', message: 'fullName is required' });
  }
  if (!profile.identity.title) {
    errors.push({ path: 'identity.title', message: 'title is required' });
  }

  validateEmailIfDefined(errors, 'identity.email', profile.identity.email);
  validateEmailIfDefined(errors, 'contact.publicEmail', profile.contact.publicEmail);

  validateUrlIfDefined(errors, 'identity.links.github', profile.identity.links.github);
  validateUrlIfDefined(errors, 'identity.links.linkedin', profile.identity.links.linkedin);
  validateUrlIfDefined(errors, 'identity.links.researchgate', profile.identity.links.researchgate);
  validateUrlIfDefined(errors, 'identity.links.orcid', profile.identity.links.orcid);
  validateUrlIfDefined(errors, 'identity.links.hal', profile.identity.links.hal);
  validateUrlIfDefined(errors, 'identity.links.theses', profile.identity.links.theses);
  validateUrlIfDefined(errors, 'identity.photoUrl', profile.identity.photoUrl);

  profile.education.forEach((item, index) => {
    if (!item.school) errors.push({ path: `education[${index}].school`, message: 'school is required' });
    if (!item.degree) errors.push({ path: `education[${index}].degree`, message: 'degree is required' });
    if (!item.startDate || !isValidDate(item.startDate)) {
      errors.push({ path: `education[${index}].startDate`, message: 'Expected date format YYYY, YYYY-MM, or YYYY-MM-DD' });
    }
    if (!isNullableDate(item.endDate)) {
      errors.push({ path: `education[${index}].endDate`, message: 'Expected date format YYYY, YYYY-MM, YYYY-MM-DD, or null for Present' });
    }
    pushIfTooLong(errors, `education[${index}].description`, item.description);
  });

  profile.experience.forEach((item, index) => {
    if (!item.company) errors.push({ path: `experience[${index}].company`, message: 'company is required' });
    if (!item.role) errors.push({ path: `experience[${index}].role`, message: 'role is required' });
    if (!item.startDate || !isValidDate(item.startDate)) {
      errors.push({ path: `experience[${index}].startDate`, message: 'Expected date format YYYY, YYYY-MM, or YYYY-MM-DD' });
    }
    if (!isNullableDate(item.endDate)) {
      errors.push({ path: `experience[${index}].endDate`, message: 'Expected date format YYYY, YYYY-MM, YYYY-MM-DD, or null for Present' });
    }
    if (!Array.isArray(item.bullets)) {
      errors.push({ path: `experience[${index}].bullets`, message: 'bullets must be an array' });
    }
    pushIfTooLong(errors, `experience[${index}].description`, item.description);
  });

  profile.projects?.forEach((item, index) => {
    if (!item.name) errors.push({ path: `projects[${index}].name`, message: 'name is required' });
    validateUrlIfDefined(errors, `projects[${index}].url`, item.url);
    if (item.startDate && !isValidDate(item.startDate)) {
      errors.push({ path: `projects[${index}].startDate`, message: 'Expected date format YYYY, YYYY-MM, or YYYY-MM-DD' });
    }
    if (!isNullableDate(item.endDate)) {
      errors.push({ path: `projects[${index}].endDate`, message: 'Expected date format YYYY, YYYY-MM, YYYY-MM-DD, or null for Present' });
    }
  });

  profile.publications?.forEach((item, index) => {
    if (!item.title) errors.push({ path: `publications[${index}].title`, message: 'title is required' });
    validateUrlIfDefined(errors, `publications[${index}].url`, item.url);
    if (item.year && !/^\d{4}$/.test(item.year)) {
      errors.push({ path: `publications[${index}].year`, message: 'year must be YYYY' });
    }
  });

  profile.theses?.forEach((item, index) => {
    if (!item.title) errors.push({ path: `theses[${index}].title`, message: 'title is required' });
    validateUrlIfDefined(errors, `theses[${index}].url`, item.url);
    if (item.year && !/^\d{4}$/.test(item.year)) {
      errors.push({ path: `theses[${index}].year`, message: 'year must be YYYY' });
    }
  });

  pushIfTooLong(errors, 'identity.summary', profile.identity.summary);
  pushIfTooLong(errors, 'identity.photoUrl', profile.identity.photoUrl);

  return errors;
};
