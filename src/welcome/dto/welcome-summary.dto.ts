export type FileSummary = {
  id: string;
  name: string;
  type: string;
  updatedAt?: string;
};

export type PhotoSummary = {
  id: string;
  thumbUrl: string;
  createdAt?: string;
};

export type AlbumSummary = {
  id: string;
  name: string;
  coverPhotoUrl?: string;
  updatedAt?: string;
};

export type WelcomeSummary = {
  recentFiles: FileSummary[];
  recentPhotos: PhotoSummary[];
  recentAlbums: AlbumSummary[];
};
