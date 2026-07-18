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
const letterTex = '\\documentclass{letter}\n\\begin{document}\nLettre\n\\end{document}';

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

  it('compiles an AltaCV document and removes temporary files', async () => {
    const service = new CvAgentLatexService();

    await expect(service.compile(cvTex, 'cv')).resolves.toEqual(Buffer.from('%PDF'));

    expect(mockedWriteFile).toHaveBeenCalledWith('/tmp/gg-cv-agent-test/document.tex', cvTex, 'utf8');
    expect(mockedExecFile).toHaveBeenCalledWith(
      'latexmk',
      expect.arrayContaining(['-pdf', '-no-shell-escape']),
      expect.objectContaining({ cwd: '/tmp/gg-cv-agent-test', timeout: 120000 }),
      expect.any(Function)
    );
    expect(mockedRm).toHaveBeenCalledWith('/tmp/gg-cv-agent-test', { recursive: true, force: true });
  });

  it('compiles a valid letter document', async () => {
    const service = new CvAgentLatexService();
    await expect(service.compile(letterTex, 'letter')).resolves.toEqual(Buffer.from('%PDF'));
  });

  it.each([
    ['', 'cv_agent_latex_invalid'],
    ['\\documentclass{altacv}', 'cv_agent_latex_document_missing'],
    ['\\documentclass{article}\n\\begin{document}x\\end{document}', 'cv_agent_altacv_template_required'],
    ['\\documentclass{book}\n\\begin{document}x\\end{document}', 'cv_agent_letter_template_invalid'],
    ['\\documentclass{altacv}\n\\begin{document}\\input{secret}\\end{document}', 'cv_agent_latex_forbidden_command']
  ])('rejects unsafe or invalid LaTeX %#', async (tex, code) => {
    const service = new CvAgentLatexService();
    const kind = code === 'cv_agent_letter_template_invalid' ? 'letter' : 'cv';

    await expect(service.compile(tex, kind)).rejects.toMatchObject({ message: code });
    expect(mockedMkdtemp).not.toHaveBeenCalled();
  });

  it('rejects an oversized source document', async () => {
    const service = new CvAgentLatexService();
    const oversized = `${cvTex}${'x'.repeat(250001)}`;
    await expect(service.compile(oversized, 'cv')).rejects.toBeInstanceOf(BadRequestException);
  });

  it.each([0, 15 * 1024 * 1024 + 1])('rejects an invalid PDF size of %s bytes', async (size) => {
    mockedStat.mockResolvedValue({ size } as Awaited<ReturnType<typeof stat>>);
    const service = new CvAgentLatexService();

    await expect(service.compile(cvTex, 'cv')).rejects.toMatchObject({ message: 'cv_agent_pdf_invalid' });
    expect(mockedRm).toHaveBeenCalled();
  });

  it('converts a compiler failure into a controlled error and cleans up', async () => {
    mockedExecFile.mockImplementation(
      (_file: string, _args: string[], _options: object, callback: (error: Error | null) => void) =>
        callback(new Error('latex failure'))
    );
    const service = new CvAgentLatexService();

    await expect(service.compile(cvTex, 'cv')).rejects.toMatchObject({ message: 'cv_agent_latex_compile_failed' });
    expect(mockedRm).toHaveBeenCalled();
  });

  it('rethrows controlled bad request and internal errors from the compile block', async () => {
    const service = new CvAgentLatexService();

    mockedWriteFile.mockRejectedValueOnce(new BadRequestException('controlled_bad_request'));
    await expect(service.compile(cvTex, 'cv')).rejects.toMatchObject({ message: 'controlled_bad_request' });

    mockedWriteFile.mockRejectedValueOnce(new InternalServerErrorException('controlled_internal_error'));
    await expect(service.compile(cvTex, 'cv')).rejects.toMatchObject({ message: 'controlled_internal_error' });
  });
});
