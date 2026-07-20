import { BadRequestException, Injectable, InternalServerErrorException } from '@nestjs/common';
import { execFile } from 'child_process';
import { mkdtemp, readFile, rm, stat, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { basename, join } from 'path';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);
const MAX_TEX_BYTES = 300_000;
const MAX_PDF_BYTES = 15 * 1024 * 1024;
const FORBIDDEN_TEX = /\\(?:write18|input|include|includeonly|openin|openout|read|write|catcode|csname|directlua|special|immediate|bibliography|addbibresource)\b/i;

export type CvAgentDocumentKind = 'cv' | 'letter';
export type CvAgentLatexSupportFile = { path: string; content: string; encoding?: 'utf8' | 'base64' };

@Injectable()
export class CvAgentLatexService {
  async compile(tex: string, kind: CvAgentDocumentKind, supportFiles: CvAgentLatexSupportFile[] = []): Promise<Buffer> {
    this.validate(tex, kind, supportFiles);
    const directory = await mkdtemp(join(tmpdir(), 'gg-cv-agent-'));
    const texPath = join(directory, 'document.tex');
    const pdfPath = join(directory, 'document.pdf');

    try {
      for (const file of this.safeSupportFiles(supportFiles)) {
        const data = file.encoding === 'base64' ? Buffer.from(file.content, 'base64') : Buffer.from(file.content, 'utf8');
        await writeFile(join(directory, file.name), data);
      }
      await writeFile(texPath, tex, 'utf8');
      await execFileAsync(
        'latexmk',
        [
          '-pdf',
          '-interaction=nonstopmode',
          '-halt-on-error',
          '-file-line-error',
          '-no-shell-escape',
          `-outdir=${directory}`,
          texPath
        ],
        {
          cwd: directory,
          timeout: 120_000,
          maxBuffer: 4 * 1024 * 1024,
          env: {
            ...process.env,
            HOME: directory,
            TEXMFOUTPUT: directory,
            openin_any: 'p',
            openout_any: 'p'
          }
        }
      );

      const metadata = await stat(pdfPath);
      if (metadata.size <= 0 || metadata.size > MAX_PDF_BYTES) {
        throw new InternalServerErrorException('cv_agent_pdf_invalid');
      }
      const pdf = await readFile(pdfPath);
      if (!pdf.subarray(0, 4).equals(Buffer.from('%PDF'))) {
        throw new InternalServerErrorException('cv_agent_pdf_invalid');
      }
      return pdf;
    } catch (error) {
      if (error instanceof BadRequestException || error instanceof InternalServerErrorException) throw error;
      throw new InternalServerErrorException('cv_agent_latex_compile_failed');
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }

  private validate(tex: string, kind: CvAgentDocumentKind, supportFiles: CvAgentLatexSupportFile[]): void {
    const value = tex.trim();
    if (!value || Buffer.byteLength(value, 'utf8') > MAX_TEX_BYTES) {
      throw new BadRequestException('cv_agent_latex_invalid');
    }
    if (!/\\begin\{document\}/.test(value) || !/\\end\{document\}/.test(value)) {
      throw new BadRequestException('cv_agent_latex_document_missing');
    }
    if (kind === 'cv' && !/\\documentclass(?:\[[^\]]*\])?\{altacv\}/i.test(value)) {
      throw new BadRequestException('cv_agent_altacv_template_required');
    }
    if (kind === 'letter' && !/\\documentclass(?:\[[^\]]*\])?\{altacv\}/i.test(value)) {
      throw new BadRequestException('cv_agent_letter_template_invalid');
    }
    if (FORBIDDEN_TEX.test(value)) {
      throw new BadRequestException('cv_agent_latex_forbidden_command');
    }
    this.safeSupportFiles(supportFiles);
  }

  private safeSupportFiles(files: CvAgentLatexSupportFile[]): Array<{ name: string; content: string; encoding: 'utf8' | 'base64' }> {
    const selected = new Map<string, { content: string; encoding: 'utf8' | 'base64' }>();
    let totalBytes = 0;
    for (const file of files.slice(0, 25)) {
      const name = basename(String(file.path || '').replace(/\\/g, '/'));
      if (!/^[A-Za-z0-9_. -]+\.(cls|tex|bib|bst|png|jpe?g|webp)$/i.test(name)) {
        throw new BadRequestException('cv_agent_latex_support_file_invalid');
      }
      const content = String(file.content || '');
      const encoding = file.encoding === 'base64' ? 'base64' : 'utf8';
      const bytes = encoding === 'base64' ? Buffer.byteLength(Buffer.from(content, 'base64')) : Buffer.byteLength(content, 'utf8');
      totalBytes += bytes;
      if (!content || totalBytes > 3_000_000) {
        throw new BadRequestException('cv_agent_latex_support_file_invalid');
      }
      if (!selected.has(name)) selected.set(name, { content, encoding });
    }
    return [...selected.entries()].map(([name, file]) => ({ name, ...file }));
  }
}
