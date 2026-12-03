"""Backend harness regressions: unittest accounting and Windows child cleanup."""
import os
from pathlib import Path
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from benchlib.probes.api import (
    EvaluatorEnvError,
    Server,
    _api_runtime_env,
    _ensure_python3_alias,
    _interpreter_env_failure,
    _needs_python_runtime,
    _own_tests_passed,
    _post_reset,
    _python3_resolves_to,
    _resolve_health_target,
    _resolve_python3_cmd,
    api_probe,
)
from benchlib.common import Metrics, RunContext

@pytest.mark.parametrize('output,count', [
    ('Ran 11 tests in 2.195s\n\nOK\n',11),
    ('Ran 1 test in 0.1s\n\nOK\n',1),
    ('Ran 5 tests in 0.1s\n\nOK (skipped=1, expected failures=1)\n',3),
    ('Ran 5 tests in 0.1s\n\nFAILED (failures=1)\n',0),
    ('3 failed, 12 passed in 0.5s',12),
    ('Tests:  8 passed, 8 total',8),
    ('# tests 4\n# pass 3\n# fail 1\n',3),
    ('Test Suites: 2 passed, 2 total\nTests: 8 passed, 8 total\n',8),
])
def test_own_test_count(output,count):
    assert _own_tests_passed(output)==count

def test_relative_run_path_produces_absolute_runtime_search_path(tmp_path,monkeypatch):
    monkeypatch.chdir(tmp_path)
    rd=Path('data/run');(rd/'_grading/api-python311/Scripts').mkdir(parents=True)
    (rd/'_grading/api-python311/bin').mkdir()
    (rd/'_grading/api-python311/Scripts/python.exe').touch()
    (rd/'_grading/api-python311/bin/python').touch()
    (rd/'_grading/api-python311/evaluator-ready.json').write_text('{}',encoding='utf-8')
    ctx=RunContext(run_dir=rd,meta={},rubric={},cfg={'external':{'api_python':'configured-python'}},metrics=Metrics())
    monkeypatch.setattr('benchlib.probes.api.run_cmd',lambda *args,**kwargs:(0,'Python 3.11.15',0))
    env=_api_runtime_env(ctx)
    assert Path(env['PATH'].split(os.pathsep)[0]).is_absolute()
    assert Path(env['VIRTUAL_ENV']).is_absolute()

def test_missing_service_regrade_does_not_keep_previous_pass_results(tmp_path):
    rd=tmp_path/'run';(rd/'output').mkdir(parents=True)
    metrics=Metrics(values={'api.tests_passed':48,'api.started':True,'files.required_ratio':1},
                    na={'api.started':'old environment failure'})
    ctx=RunContext(run_dir=rd,meta={},rubric={},cfg={},metrics=metrics)
    api_probe(ctx,{})
    assert metrics.values.get('api.bench_json') is False
    assert 'api.tests_passed' not in metrics.values
    assert 'api.started' not in metrics.values
    assert not metrics.na
    assert metrics.values['files.required_ratio']==1


def test_python3_alias_is_created_next_to_isolated_interpreter(tmp_path):
    """Windows `python -m venv` writes only python.exe; the seed's `python3` start
    command needs an alias or it resolves to the Store App Execution Alias."""
    scripts=tmp_path/'Scripts';scripts.mkdir()
    exe=scripts/('python.exe' if os.name=='nt' else 'bin/python')
    if os.name!='nt':(tmp_path/'bin').mkdir();exe=tmp_path/'bin'/'python'
    exe.write_bytes(b'fake')
    _ensure_python3_alias(exe)
    alias=exe.parent/('python3.exe' if os.name=='nt' else 'python3')
    assert alias.exists(),'python3 alias was not created'
    assert alias.read_bytes()==b'fake'


def test_python3_resolution_detects_store_alias_fallthrough(tmp_path):
    """Resolution must be verified against the intended interpreter, not merely
    'some python3 exists on PATH' — the Store alias satisfies the latter."""
    real=tmp_path/'real';real.mkdir();exe=real/('python.exe' if os.name=='nt' else 'python')
    exe.write_bytes(b'fake')
    other=tmp_path/'other';other.mkdir();decoy=other/('python3.exe' if os.name=='nt' else 'python3')
    decoy.write_bytes(b'')
    env={'PATH':str(other)}
    assert not _python3_resolves_to(env,exe),'decoy python3 must not count as resolved'
    env2={'PATH':str(real)+os.pathsep+str(other)}
    _ensure_python3_alias(exe)
    assert _python3_resolves_to(env2,exe),'created alias should resolve'


@pytest.mark.parametrize('cmd,log,expected',[
    ('python3 app.py','Python was not found; run without arguments to install from the Microsoft Store, or disable this shortcut from Settings > Apps > Advanced app settings > App execution aliases.',True),
    ('python3 app.py',"'python3' is not recognized as an internal or external command",True),
    ('python3 app.py','python3: command not found',True),
    ('python3 app.py','Traceback (most recent call last):\n  File "app.py", line 3, in <module>\nImportError: boom',False),
    ('python app.py','Python was not found; run without arguments to install from the Microsoft Store',False),
    ('node server.js','StudySpot API listening on port 1234',False),
])
def test_interpreter_env_failure_classification(tmp_path,cmd,log,expected):
    p=tmp_path/'server.log';p.write_text(log,encoding='utf-8')
    assert (_interpreter_env_failure(cmd,p) is not None)==expected


def test_store_alias_failure_marks_api_na_instead_of_zero(tmp_path,monkeypatch):
    """A dead host interpreter must leave the api items unmeasurable (N/A), not
    scored 0 — otherwise G1 zeroes an otherwise complete run and blames the model."""
    import benchlib.probes.api as apimod
    proj=tmp_path/'run'/'output'/'proj';proj.mkdir(parents=True)
    (proj/'bench.json').write_text(
        '{"start": "python3 app.py", "setup": "", "test": "python3 -m pytest -q tests", "health": "/health"}',
        encoding='utf-8')
    (proj/'app.py').write_text('',encoding='utf-8')
    metrics=Metrics(values={'api.tests_passed':48})
    ctx=RunContext(run_dir=tmp_path/'run',meta={},rubric={'deliverable_dir':'proj'},
                   cfg={'external':{}},metrics=metrics)
    def fake_start(self):
        Path(self.log).write_text('Python was not found; run without arguments to install from the Microsoft Store',encoding='utf-8')
    monkeypatch.setattr(apimod.Server,'start',fake_start)
    monkeypatch.setattr(apimod,'_wait_health',lambda *a,**k:None)
    apimod.api_probe(ctx,{})
    assert not any(k.startswith('api.') for k in metrics.values),'every api metric is unmeasurable'
    assert any(k.startswith('api.') for k in metrics.na),'api metrics must be registered as N/A'
    assert metrics.notes,'the environment defect must be recorded in notes'


def test_real_service_failure_is_still_scored_not_na(tmp_path,monkeypatch):
    """Guard against over-correction: a genuine crash in the model's own code must
    stay a scored failure, so G1 still fires and the run is not excused."""
    import benchlib.probes.api as apimod
    proj=tmp_path/'run'/'output'/'proj';proj.mkdir(parents=True)
    (proj/'bench.json').write_text('{"start": "python3 app.py", "setup": "", "test": "", "health": "/health"}',encoding='utf-8')
    (proj/'app.py').write_text('',encoding='utf-8')
    metrics=Metrics()
    ctx=RunContext(run_dir=tmp_path/'run',meta={},rubric={'deliverable_dir':'proj'},
                   cfg={'external':{}},metrics=metrics)
    def fake_start(self):
        Path(self.log).write_text('Traceback (most recent call last):\n  File "app.py", line 3\nImportError: no module named flask',encoding='utf-8')
    monkeypatch.setattr(apimod.Server,'start',fake_start)
    monkeypatch.setattr(apimod,'_wait_health',lambda *a,**k:None)
    apimod.api_probe(ctx,{})
    assert metrics.values.get('api.started') is False
    assert not metrics.na,'a real crash must remain a scored failure'

@pytest.mark.skipif(os.name!='nt',reason='Windows shell child cleanup')
def test_windows_server_stop_closes_shell_and_child(tmp_path):
    with socket.socket() as s:
        s.bind(('127.0.0.1',0));port=s.getsockname()[1]
    code=f"from http.server import HTTPServer,BaseHTTPRequestHandler; HTTPServer(('127.0.0.1',{port}),BaseHTTPRequestHandler).serve_forever()"
    server=Server(f'"{sys.executable}" -u -c "{code}"',tmp_path,os.environ.copy(),tmp_path/'server.log')
    server.start()
    def listening():
        with socket.socket() as sock:
            sock.settimeout(.2)
            return sock.connect_ex(('127.0.0.1',port))==0
    try:
        deadline=time.monotonic()+10
        while not listening() and time.monotonic()<deadline:time.sleep(.05)
        assert listening(),'test server failed to bind'
        server.stop()
        assert server.proc.poll() is not None,'server shell is still alive'
        assert not listening(),'server child is still listening after stop'
    finally:
        if server.proc.poll() is None:
            subprocess.run(['taskkill','/PID',str(server.proc.pid),'/T','/F'],capture_output=True,creationflags=subprocess.CREATE_NO_WINDOW)
            server.proc.wait(timeout=10)
        if not server.fh.closed:server.fh.close()


@pytest.mark.parametrize('output,ok,count', [
    ('ℹ tests 14\nℹ pass 14\nℹ fail 0\n', True, 14),
    ('=== RUN   TestA\n--- PASS: TestA (0.01s)\n--- PASS: TestB (0.02s)\nPASS\n', True, 2),
    ('12/12 integration tests passed\n', True, 12),
    ('3/10 passed\n', False, 3),
    ('ALL PASS - 16 checks\n', True, 16),
    ('passed: 18, failed: 0\n', True, 18),
    ('PASS=9\n', True, 9),
    ('14 checks, 0 failures\n', True, 14),
    ('done: 11 ok, 0 failed\n', True, 11),
    ('全部测试通过 10 / 10\n', True, 10),
    ('15/15 项测试通过\n', True, 15),
    ('结果：42 个用例，PASS=42，FAIL=0，SKIP=0\n', True, 42),
    ('................ [100%]\n', True, 16),
    ('PASS create blob\nPASS range download\nPASS etag 304\n', True, 3),
    # 负面反例：无数字单行总结、跨行端口号或失败输出绝不伪造通过数
    ('Running ledger test suite against http://127.0.0.1:51973\nAll ledger tests passed successfully!\n', True, 0),
    ('ALL PASS\n', True, 0),
    ('未通过 3 项\n', False, 0),
    ('FAIL test_a\nPASS test_b\nPASS test_c\n', False, 0),
    ('3 failed, 0 passed in 0.4s\n', False, 0),
])
def test_p12_own_test_count_extended_formats(output, ok, count):
    assert _own_tests_passed(output, ok=ok) == count


@pytest.mark.parametrize('cmd,log,expected', [
    ("python3 ledger/server.py", "C:\\venv\\python.exe: can't open file 'D:\\run\\api_project\\ledger\\server.py': [Errno 2] No such file or directory", False),
    ("python3 app.py", "FileNotFoundError: [Errno 2] No such file or directory: 'schema.sql'", False),
    ("python3 app.py", "/usr/bin/env: 'python3': No such file or directory", True),
    ("python3 app.py", "/bin/sh: 1: python3: not found", True),
])
def test_p16_interpreter_env_failure_does_not_excuse_missing_model_file(tmp_path, cmd, log, expected):
    p = tmp_path / 'server.log'
    p.write_text(log, encoding='utf-8')
    assert (_interpreter_env_failure(cmd, p) is not None) == expected


def test_p16_resolve_python3_cmd_on_windows(monkeypatch):
    if os.name != 'nt':
        pytest.skip('Windows-only python3 alias rewrite')
    monkeypatch.setattr('benchlib.probes.api.shutil.which', lambda name, path=None: (
        r'C:\Users\u\AppData\Local\Microsoft\WindowsApps\python3.exe' if name == 'python3' else None
    ))
    rewritten = _resolve_python3_cmd('python3 app.py --port 8000', {'PATH': ''})
    assert rewritten == f'"{sys.executable}" app.py --port 8000'


def test_p22_node_service_skips_python_venv_and_pip_failure_marks_na(tmp_path, monkeypatch):
    assert _needs_python_runtime({'start': 'node src/server.js', 'setup': '', 'test': 'node test/run.js', 'health': '/health'}) is False
    assert _needs_python_runtime({'start': 'go run .', 'health': '/health'}) is False
    assert _needs_python_runtime({'start': 'python3 app.py', 'health': '/health'}) is True
    assert _needs_python_runtime({'start': 'node src/server.js', 'test': 'pytest tests', 'health': '/health'}) is True

    import benchlib.probes.api as apimod
    proj = tmp_path / 'run' / 'output' / 'proj'
    proj.mkdir(parents=True)
    (proj / 'bench.json').write_text('{"start": "python3 app.py", "health": "/health"}', encoding='utf-8')
    (proj / 'app.py').write_text('', encoding='utf-8')
    metrics = Metrics()
    ctx = RunContext(run_dir=tmp_path / 'run', meta={}, rubric={'deliverable_dir': 'proj'}, cfg={'external': {'api_python': 'py'}}, metrics=metrics)
    monkeypatch.setattr(apimod, '_api_runtime_env', lambda *a, **k: (_ for _ in ()).throw(EvaluatorEnvError('ProxyError: PyPI unreachable')))
    apimod.api_probe(ctx, {})
    assert not any(k.startswith('api.') for k in metrics.values)
    assert metrics.is_na('api.started')
    assert any('ProxyError' in n for n in metrics.notes)


def test_p24_reset_supports_bodyless_and_json_servers_and_fails_404():
    from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
    import threading
    tasks_common = Path(__file__).resolve().parents[2] / 'tasks' / '_common' / 'hidden'
    if str(tasks_common) not in sys.path:
        sys.path.insert(0, str(tasks_common))
    import bt

    mode = {'kind': 'reject_body'}

    class H(BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def do_POST(self):
            n = int(self.headers.get('Content-Length') or 0)
            body = self.rfile.read(n) if n else b''
            if mode['kind'] == 'reject_body':
                self.send_response(400 if body else 204)
            elif mode['kind'] == 'require_json':
                self.send_response(200 if body == b'{}' else 400)
            else:
                self.send_response(404)
            self.end_headers()

    srv = ThreadingHTTPServer(('127.0.0.1', 0), H)
    port = srv.server_address[1]
    th = threading.Thread(target=srv.serve_forever, daemon=True)
    th.start()
    base = f'http://127.0.0.1:{port}'
    try:
        mode['kind'] = 'reject_body'
        bt.reset(base=base)
        assert _post_reset(base) is True

        mode['kind'] = 'require_json'
        bt.reset(base=base)
        assert _post_reset(base) is True

        mode['kind'] = 'missing'
        with pytest.raises(AssertionError):
            bt.reset(base=base)
        assert _post_reset(base) is False
    finally:
        srv.shutdown()
        srv.server_close()


def test_p25_resolve_health_target_accepts_loopback_port_template_and_rejects_invalid(tmp_path):
    base = 'http://127.0.0.1:43210'
    assert _resolve_health_target(base, '/health') == ('url', 'http://127.0.0.1:43210/health', None)
    assert _resolve_health_target(base, 'http://127.0.0.1:$PORT/health') == ('url', 'http://127.0.0.1:43210/health', None)
    assert _resolve_health_target(base, 'http://localhost:${PORT}/api/health?ok=1') == ('url', 'http://127.0.0.1:43210/api/health?ok=1', None)
    assert _resolve_health_target(base, 'http://127.0.0.1:%PORT%/health') == ('url', 'http://127.0.0.1:43210/health', None)

    for bad in (
        'http://example.com/health',
        'http://127.0.0.1:8080/health',
        'https://127.0.0.1:$PORT/health',
        'http://127.0.0.1:$PORT/health extra',
    ):
        kind, _, reason = _resolve_health_target(base, bad)
        assert kind == 'invalid' and reason

    # 集成校验：非本机/错端口 health URL 立即标 health_format_error + started=False
    proj = tmp_path / 'run' / 'output' / 'proj'
    proj.mkdir(parents=True)
    (proj / 'bench.json').write_text('{"start": "node srv.js", "health": "http://example.com/health"}', encoding='utf-8')
    metrics = Metrics()
    ctx = RunContext(run_dir=tmp_path / 'run', meta={}, rubric={'deliverable_dir': 'proj'}, cfg={}, metrics=metrics)
    api_probe(ctx, {})
    assert metrics.values.get('api.health_format_error') is True
    assert metrics.values.get('api.started') is False

