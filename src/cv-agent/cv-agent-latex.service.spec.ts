import { BadRequestException, InternalServerErrorException } from '@nestjs/common';
import { execFile } from 'child_process';
import { mkdtemp, readFile, rm, stat, writeFile } from 'fs/promises';
import { CvAgentLatexService } from './cv-agent-latex.service';

jest.mock('child_process', () => ({ execFile: jest.fn() }));
jest.mock('fs/promises', () => ({
  mkdtemp: jest.fn(),
  readFile: jest.fn(),
  rm: jest.fn(),
  stat: jest.fn(),
  writeFile: jest.fn()
}));

const mockedExecFile = execFile as unknown as jest.Mock;
const mockedMkdtemp = mkdtemp as jest.MockedFunction<typeof mkdtemp>;
const mockedReadFile = readFile as jest.MockedFunction<typeof readFile>;
const mockedRm = rm as jest.MockedFunction<typeof rm>;
const mockedStat = stat as jest.MockedFunction<typeof stat>;
const mockedWriteFile = writeFile as jest.MockedFunction<typeof writeFile>;

const cvTex = '\\documentclass{altacv}\n\\begin{document}\nCV\n\\end{document}';
const letterTex = '\\documentclass{altacv}\n\\begin{document}\nLettre\n\\end{document}';

describe('CvAgentLatexService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedMkdtemp.mockResolvedValue('/tmp/gg-cv-agent-test');
    mockedWriteFile.mockResolvedValue(undefined);
    mockedStat.mockResolvedValue({ size: 12 } as Awaited<ReturnType<typeof stat>>);
    mockedReadFile.mockResolvedValue(Buffer.from('%PDF'));
    mockedRm.mockResolvedValue(undefined);
    mockedExecFile.mockImplementation(
      (_file: string, _args: string[], _options: object, callback: (error: Error | null, value?: object) => void) =>
        callback(null, { stdout: '', stderr: '' })
    );
  });

  it('compiles AltaCV with shell escape disabled and removes temporary files', async () => {
    const service = new CvAgentLatexService();
    await expect(service.compile(cvTex, 'cv', [{ path: 'templates/cv/altacv.cls', content: 'class' }])).resolves.toEqual(Buffer.from('%PDF'));
    expect(mockedWriteFile).toHaveBeenCalledWith('/tmp/gg-cv-agent-test/altacv.cls', Buffer.from('class', 'utf8'));
    expect(mockedWriteFile).toHaveBeenCalledWith('/tmp/gg-cv-agent-test/document.tex', cvTex, 'utf8');
    expect(mockedExecFile).toHaveBeenCalledWith(
      'latexmk',
      expect.arrayContaining(['-pdf', '-no-shell-escape']),
      expect.objectContaining({
        cwd: '/tmp/gg-cv-agent-test',
        timeout: 120000,
        env: expect.objectContaining({ HOME: '/tmp/gg-cv-agent-test', openin_any: 'p', openout_any: 'p' })
      }),
      expect.any(Function)
    );
    expect(mockedRm).toHaveBeenCalledWith('/tmp/gg-cv-agent-test', { recursive: true, force: true });
  });

  it('compiles a valid deterministic letter', async () => {
    await expect(new CvAgentLatexService().compile(letterTex, 'letter')).resolves.toEqual(Buffer.from('%PDF'));
  });

  it('writes imported template images as binary support files', async () => {
    await expect(new CvAgentLatexService().compile(cvTex, 'cv', [
      { path: 'moi.jpeg', content: Buffer.from([255, 216, 255, 217]).toString('base64'), encoding: 'base64' }
    ])).resolves.toEqual(Buffer.from('%PDF'));

    expect(mockedWriteFile).toHaveBeenCalledWith('/tmp/gg-cv-agent-test/moi.jpeg', Buffer.from([255, 216, 255, 217]));
  });

  it.each([
    ['', 'cv_agent_latex_invalid', 'cv'],
    ['\\documentclass{altacv}', 'cv_agent_latex_document_missing', 'cv'],
    ['\\documentclass{article}\n\\begin{document}x\\end{document}', 'cv_agent_altacv_template_required', 'cv'],
    ['\\documentclass{article}\n\\begin{document}x\\end{document}', 'cv_agent_letter_template_invalid', 'letter'],
    ['\\documentclass{book}\n\\begin{document}x\\end{document}', 'cv_agent_letter_template_invalid', 'letter'],
    ['\\documentclass{altacv}\n\\begin{document}\\input{secret}\\end{document}', 'cv_agent_latex_forbidden_command', 'cv'],
    ['\\documentclass{altacv}\n\\begin{document}\\write18{cmd}\\end{document}', 'cv_agent_latex_forbidden_command', 'cv']
  ])('rejects invalid or unsafe LaTeX %#', async (tex, code, kind) => {
    await expect(new CvAgentLatexService().compile(tex, kind as 'cv' | 'letter')).rejects.toMatchObject({ message: code });
    expect(mockedMkdtemp).not.toHaveBeenCalled();
  });

  it('rejects an oversized source', async () => {
    const oversized = `${cvTex}${'x'.repeat(300001)}`;
    await expect(new CvAgentLatexService().compile(oversized, 'cv')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects unsafe LaTeX support files', async () => {
    await expect(new CvAgentLatexService().compile(cvTex, 'cv', [{ path: '../evil.sty', content: 'bad' }])).rejects.toMatchObject({
      message: 'cv_agent_latex_support_file_invalid'
    });
    expect(mockedMkdtemp).not.toHaveBeenCalled();
  });

  it('rejects empty LaTeX support files before creating a build directory', async () => {
    await expect(new CvAgentLatexService().compile(cvTex, 'cv', [{ path: 'altacv.cls', content: '' }])).rejects.toMatchObject({
      message: 'cv_agent_latex_support_file_invalid'
    });
    expect(mockedMkdtemp).not.toHaveBeenCalled();
  });

  it.each([0, 15 * 1024 * 1024 + 1])('rejects an invalid PDF size of %s bytes', async (size) => {
    mockedStat.mockResolvedValue({ size } as Awaited<ReturnType<typeof stat>>);
    await expect(new CvAgentLatexService().compile(cvTex, 'cv')).rejects.toMatchObject({ message: 'cv_agent_pdf_invalid' });
    expect(mockedRm).toHaveBeenCalled();
  });

  it('rejects a compiled file that is not a PDF', async () => {
    mockedReadFile.mockResolvedValue(Buffer.from('not a pdf'));

    await expect(new CvAgentLatexService().compile(cvTex, 'cv')).rejects.toMatchObject({ message: 'cv_agent_pdf_invalid' });
    expect(mockedRm).toHaveBeenCalled();
  });

  it('maps compiler failures and preserves controlled errors', async () => {
    mockedExecFile.mockImplementationOnce(
      (_file: string, _args: string[], _options: object, callback: (error: Error | null) => void) => callback(new Error('latex failure'))
    );
    await expect(new CvAgentLatexService().compile(cvTex, 'cv')).rejects.toMatchObject({ message: 'cv_agent_latex_compile_failed' });
    expect(mockedRm).toHaveBeenCalled();

    mockedWriteFile.mockRejectedValueOnce(new BadRequestException('controlled_bad_request'));
    await expect(new CvAgentLatexService().compile(cvTex, 'cv')).rejects.toMatchObject({ message: 'controlled_bad_request' });

    mockedWriteFile.mockRejectedValueOnce(new InternalServerErrorException('controlled_internal_error'));
    await expect(new CvAgentLatexService().compile(cvTex, 'cv')).rejects.toMatchObject({ message: 'controlled_internal_error' });
  });
});
