export type CvDateValue = string | null;

export type CvProfileIdentityLinks = {
  github?: string;
  linkedin?: string;
  researchgate?: string;
  orcid?: string;
  hal?: string;
  theses?: string;
};

export type CvProfileIdentity = {
  fullName: string;
  title: string;
  location: string;
  summary: string;
  photoUrl?: string;
  email?: string;
  phone?: string;
  links: CvProfileIdentityLinks;
};

export type CvProfileEducation = {
  school: string;
  degree: string;
  field: string;
  startDate: string;
  endDate: CvDateValue;
  location: string;
  description?: string;
  logoKey?: string;
};

export type CvProfileExperience = {
  company: string;
  role: string;
  startDate: string;
  endDate: CvDateValue;
  location: string;
  bullets: string[];
  description?: string;
  logoKey?: string;
};

export type CvProfileSkills = {
  languages: string[];
  programming: string[];
  tools: string[];
};

export type CvProfileProject = {
  name: string;
  description?: string;
  url?: string;
  technologies?: string[];
  startDate?: string;
  endDate?: CvDateValue;
};

export type CvProfilePublication = {
  title: string;
  authors?: string[];
  venue?: string;
  year?: string;
  url?: string;
  doi?: string;
};

export type CvProfileThesis = {
  title: string;
  institution?: string;
  year?: string;
  url?: string;
  thesisId?: string;
  summary?: string;
};

export type CvProfileContact = {
  publicEmail?: string;
  contactFormEnabled?: boolean;
};

export type CvProfile = {
  identity: CvProfileIdentity;
  education: CvProfileEducation[];
  experience: CvProfileExperience[];
  skills: CvProfileSkills;
  projects?: CvProfileProject[];
  publications?: CvProfilePublication[];
  theses?: CvProfileThesis[];
  interests?: string[];
  contact: CvProfileContact;
};

export type CvHelperValidationError = {
  path: string;
  message: string;
};
