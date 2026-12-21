import atexit
import gzip
import json
import os
import shutil
import sqlite3
import tempfile
import threading
import time
import unittest
from unittest.mock import patch


TEST_DIR = tempfile.mkdtemp(prefix="deltasigma-security-")
TEST_DB = os.path.join(TEST_DIR, "test.sqlite3")
atexit.register(shutil.rmtree, TEST_DIR, ignore_errors=True)

os.environ["DATABASE_PATH"] = TEST_DB
os.environ.pop("DATABASE_URL", None)
os.environ.pop("RENDER", None)
os.environ["SECRET_KEY"] = "test-secret-key-with-sufficient-randomness"
os.environ["CALCULATORS_ENABLED"] = "false"
os.environ["RATE_LIMIT_ENABLED"] = "true"
os.environ["CONTACT_FORM_MIN_SECONDS"] = "2"
os.environ['WHITEBOARD_IMAGE_MAINTENANCE_ENABLED'] = 'false'

import app as app_module  # noqa: E402
from app import _rate_limit_buckets, app  # noqa: E402
from auth_storage import (  # noqa: E402
    ANALYTICS_RESET_KEY,
    create_parent_access_token,
    create_user,
    get_student_credentials,
    init_auth_db,
)


class SecurityTests(unittest.TestCase):
    def setUp(self):
        self.client = app.test_client()
        _rate_limit_buckets.clear()
        app_module.CALCULATORS_ENABLED = False

        with app_module._schedule_cache_lock:
            app_module._schedule_cache["rows"] = None
            app_module._schedule_cache["updated_at"] = 0.0
            app_module._schedule_cache["retry_at"] = 0.0

        with sqlite3.connect(TEST_DB) as connection:
            connection.execute("DELETE FROM site_analytics_daily")
            connection.execute("DELETE FROM site_analytics_visitors")
            connection.execute("DELETE FROM site_analytics_sessions")
            connection.execute("DELETE FROM site_analytics_campaigns")
            connection.execute("DELETE FROM security_rate_limits")
            connection.execute("DELETE FROM speed_training_attempts")
            connection.execute("DELETE FROM speed_training_results")
            connection.execute("DELETE FROM task_review_items")
            connection.execute("DELETE FROM student_notifications")
            connection.execute("DELETE FROM task_progress")
            connection.execute("DELETE FROM parent_access_tokens")
            connection.execute("DELETE FROM schedule_reservations")
            connection.execute("DELETE FROM contact_messages")
            connection.execute("DELETE FROM users")
            connection.execute("DELETE FROM site_settings WHERE key = 'schedule_snapshot'")
            connection.commit()

    def contact_count(self):
        with sqlite3.connect(TEST_DB) as connection:
            return connection.execute("SELECT COUNT(*) FROM contact_messages").fetchone()[0]

    def reserved_terms(self):
        with sqlite3.connect(TEST_DB) as connection:
            return [row[0] for row in connection.execute(
                "SELECT term_label FROM schedule_reservations ORDER BY term_label"
            ).fetchall()]

    def valid_contact_payload(self):
        return {
            "contact": "+48 501 234 567",
            "message": "Proszę o kontakt.",
            "form_started_at": int((time.time() - 5) * 1000),
            "website": "",
        }

    def test_admin_reads_only_selected_student_training_with_complete_summary_and_pagination(self):
        with app.app_context():
            student = create_user('training-view', 'Uczeń', 'test-password')
            other = create_user('training-other', 'Inny uczeń', 'test-password')
            admin = create_user('training-admin', 'Admin', 'test-password',role='admin')
            sh, ah = ({'Authorization':'Bearer '+app_module.create_auth_token(user)} for user in (student,admin))
            for index in range(23):
                app_module.record_speed_training_result(student['id'], {'level':'mp','topic':'formulas-v1-lesson_1',
                    'round_seconds':60,'correct_count':index,'mistake_count':1,'best_streak':index,'average_time_seconds':2})
            app_module.record_speed_training_result(other['id'], {'level':'eo','correct_count':999,'round_seconds':60})
        endpoint=f"/api/admin/students/{student['id']}/speed-training"
        self.assertEqual(self.client.get(endpoint).status_code,401)
        self.assertEqual(self.client.get(endpoint,headers=sh).status_code,403)
        data=self.client.get(endpoint,headers=ah).get_json()
        self.assertEqual(data['summary'], {'rounds':23,'correct':253,'mistakes':23,'seconds':1380})
        self.assertEqual(len(data['history']),20)
        self.assertEqual(data['history'][0]['correct_count'],22)
        self.assertNotIn('user_id',data['history'][0])
        older=self.client.get(endpoint+f"?before={data['next_cursor']}",headers=ah).get_json()
        self.assertEqual(len(older['history']),3)
        self.assertIsNone(older['next_cursor'])
        self.assertEqual(older['summary'],data['summary'])
        self.assertFalse(set(item['id'] for item in data['history']) & set(item['id'] for item in older['history']))
        for cursor in ('0','-1','abc','1.5','9223372036854775808'):
            self.assertEqual(self.client.get(endpoint+'?before='+cursor,headers=ah).status_code,400)
        self.assertEqual(self.client.get(f"/api/admin/students/{admin['id']}/speed-training",headers=ah).status_code,404)
        with app.app_context():
            empty = create_user('training-empty', 'Bez treningów', 'test-password')
        result=self.client.get(f"/api/admin/students/{empty['id']}/speed-training",headers=ah)
        self.assertEqual(result.get_json()['summary']['rounds'],0)
        self.assertEqual(result.get_json()['history'],[])

    def test_admin_progress_bundles_discussion_tasks_only_on_request(self):
        with app.app_context():
            student = create_user("progress-student", "Uczeń", "test-password")
            admin = create_user("progress-admin", "Admin", "test-password", role="admin", level=None)
            sh = {"Authorization": "Bearer " + app_module.create_auth_token(student)}
            ah = {"Authorization": "Bearer " + app_module.create_auth_token(admin)}
        endpoint = f"/api/admin/students/{student['id']}/progress"
        self.assertEqual(self.client.get(endpoint + "?include_review_tasks=1").status_code, 401)
        self.assertEqual(self.client.get(endpoint + "?include_review_tasks=1", headers=sh).status_code, 403)
        progress = [{"id": 7, "submitted_answer": "3/4", "earned_points": 1}]
        reviews = [{"id": 9, "file": "zd1.png"}]
        with patch.object(app_module, "progress_for_user", return_value=progress) as progress_query, \
                patch.object(app_module, "review_tasks_for_user", return_value=reviews) as review_query:
            ordinary = self.client.get(endpoint, headers=ah)
            self.assertEqual(ordinary.status_code, 200)
            self.assertNotIn("review_tasks", ordinary.get_json())
            review_query.assert_not_called()
            progress_query.reset_mock()
            bundled = self.client.get(endpoint + "?include_review_tasks=1", headers=ah)
            self.assertEqual(bundled.status_code, 200)
            self.assertEqual(bundled.get_json()["progress"], progress)
            self.assertEqual(bundled.get_json()["review_tasks"], reviews)
            progress_query.assert_called_once_with(student["id"])
            review_query.assert_called_once_with(student["id"])
            self.assertIn("no-store", bundled.headers["Cache-Control"])
        self.assertEqual(self.client.get(f"/api/admin/students/{admin['id']}/progress?include_review_tasks=1", headers=ah).status_code, 404)

    def test_admin_batch_catalog_is_private_and_returns_only_requested_manifests(self):
        with app.app_context():
            student = create_user("catalog-student", "Uczeń", "test-password")
            admin = create_user("catalog-admin", "Admin", "test-password", role="admin", level=None)
            sh = {"Authorization": "Bearer " + app_module.create_auth_token(student)}
            ah = {"Authorization": "Bearer " + app_module.create_auth_token(admin)}
        endpoint = "/api/admin/task-catalog"
        sources = ["zadania/kurs/mp/lekcja_5/lekcja_5_zadania_dowodowe.json",
                   "zadania/mp/2023/maj/2023_cke_p_m.json"]
        body = {"sources": sources + sources[:1]}
        self.assertEqual(self.client.post(endpoint, json=body).status_code, 401)
        self.assertEqual(self.client.post(endpoint, headers=sh, json=body).status_code, 403)
        response = self.client.post(endpoint, headers=ah, json=body)
        self.assertEqual(response.status_code, 200)
        self.assertEqual([group["path"] for group in response.get_json()["catalog"]], sources)
        for group in response.get_json()["catalog"]:
            path = os.path.join(os.path.dirname(app_module.COURSE_ASSET_ROOT), group["path"].removeprefix("zadania/"))
            with open(path, encoding="utf-8") as manifest:
                self.assertEqual(group["tasks"], json.load(manifest))
        self.assertIn("no-store", response.headers["Cache-Control"])
        compressed = self.client.post(endpoint, headers={**ah, "Accept-Encoding": "gzip"}, json=body)
        self.assertEqual(compressed.headers.get("Content-Encoding"), "gzip")
        self.assertEqual(json.loads(gzip.decompress(compressed.data)), response.get_json())

    def test_admin_batch_catalog_rejects_invalid_paths_and_malformed_input(self):
        with app.app_context():
            admin = create_user("catalog-path-admin", "Admin", "test-password", role="admin", level=None)
            ah = {"Authorization": "Bearer " + app_module.create_auth_token(admin)}
        endpoint = "/api/admin/task-catalog"
        for body in [[], ["zadania/mp/test.json"], "manifest", 42]:
            self.assertEqual(self.client.post(endpoint, headers=ah, json=body).status_code, 400)
        invalid = [None, "file.json", [], [None], [{}], ["file.json"] * 65,
                   ["backend/instance/deltasigma.sqlite3"], ["/zadania/mp/test.json"],
                   ["zadania/kurs/mp/../../../backend/secret.json"],
                   ["zadania/mp/./test.json"], ["zadania/mp/test.json/extra"],
                   ["zadania/mp/test.json?token=1"], ["zadania/mp/test\\file.json"]]
        for sources in invalid:
            with self.subTest(sources=sources):
                response = self.client.post(endpoint, headers=ah, json={"sources": sources})
                self.assertEqual(response.status_code, 400)
        with tempfile.TemporaryDirectory() as assets:
            os.makedirs(os.path.join(assets, "kurs", "mp"))
            with patch.object(app_module, "COURSE_ASSET_ROOT", os.path.join(assets, "kurs")):
                missing = self.client.post(endpoint, headers=ah, json={"sources": ["zadania/kurs/mp/missing.json"]})
                self.assertEqual(missing.status_code, 404)
                manifest_path = os.path.join(assets, "kurs", "mp", "invalid.json")
                with open(manifest_path, "w", encoding="utf-8") as manifest:
                    json.dump({"secret": "not a task manifest"}, manifest)
                malformed = self.client.post(endpoint, headers=ah, json={"sources": ["zadania/kurs/mp/invalid.json"]})
                self.assertEqual(malformed.status_code, 400)
                with tempfile.NamedTemporaryFile(suffix=".json") as outside:
                    os.symlink(outside.name, os.path.join(assets, "kurs", "mp", "link.json"))
                    escaped = self.client.post(endpoint, headers=ah, json={"sources": ["zadania/kurs/mp/link.json"]})
                    self.assertEqual(escaped.status_code, 400)

    def test_daily_analytics_badge_is_admin_only_and_does_not_load_the_full_report(self):
        anonymous = self.client.get("/api/admin/analytics/today")
        self.assertEqual(anonymous.status_code, 401)
        with app.app_context():
            student = create_user("badge-student", "Uczeń", "test-password")
            admin = create_user("badge-admin", "Admin", "test-password", role="admin", level=None)
            student_headers = {"Authorization": "Bearer " + app_module.create_auth_token(student)}
            admin_headers = {"Authorization": "Bearer " + app_module.create_auth_token(admin)}
            day = app_module.site_analytics_today()["range_end"]
        self.assertEqual(self.client.get("/api/admin/analytics/today", headers=student_headers).status_code, 403)
        with sqlite3.connect(TEST_DB) as connection:
            connection.executemany("INSERT INTO site_analytics_visitors (day, visitor_hash, path) VALUES (?, ?, ?)", [
                (day, "visitor-1", "/"), (day, "visitor-1", "/zapisy.html"), (day, "visitor-2", "/"),
                ("2020-01-01", "visitor-3", "/"),
            ])
        with patch.object(app_module, "site_analytics_summary") as full_report:
            response = self.client.get("/api/admin/analytics/today", headers=admin_headers)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json()["daily"], [{"day": day, "visitors": 2}])
        full_report.assert_not_called()

    def test_calculators_are_disabled_at_api_level(self):
        response = self.client.post(
            "/api/poly",
            json={"coeffs": [1, 0, -1]},
        )

        self.assertEqual(response.status_code, 404)

    def test_schedule_proxy_returns_the_public_grid(self):
        class SheetResponse:
            def __enter__(self):
                return self

            def __exit__(self, _type, _value, _traceback):
                return False

            def read(self, _size):
                return b"Godz.,Pn.,Wt.\n8:00,,zajete\n9:00,zajete,\n"

        with patch.object(app_module, "urlopen", return_value=SheetResponse()) as mocked_urlopen:
            response = self.client.get(
                "/api/schedule",
                headers={"Origin": "https://deltasigma.pl"},
            )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            response.get_json()["schedule"],
            [
                ["Godz.", "Pn.", "Wt."],
                ["8:00", "", "zajete"],
                ["9:00", "zajete", ""],
            ],
        )
        self.assertEqual(
            response.headers.get("Access-Control-Allow-Origin"),
            "https://deltasigma.pl",
        )
        self.assertEqual(
            mocked_urlopen.call_args.args[0].full_url,
            app_module.SCHEDULE_SHEET_URL,
        )

    def test_schedule_proxy_uses_last_valid_schedule_if_google_is_unavailable(self):
        cached_rows = [["Godz.", "Pn."], ["8:00", ""]]

        with app_module._schedule_cache_lock:
            app_module._schedule_cache["rows"] = cached_rows
            app_module._schedule_cache["updated_at"] = 0.0

        with patch.object(app_module, "urlopen", side_effect=OSError("offline")):
            response = self.client.get("/api/schedule")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json()["schedule"], cached_rows)

    def test_schedule_snapshot_survives_a_worker_restart_without_google(self):
        rows = [["Godz.", "Pn."], ["8:00", ""]]
        with app.app_context():
            app_module.save_schedule_snapshot(rows, time.time())
        with patch.object(app_module, "urlopen") as download:
            response = self.client.get("/api/schedule")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json()["schedule"], rows)
        download.assert_not_called()

    def test_expired_schedule_is_returned_while_one_refresh_runs_in_background(self):
        rows = [["Godz.", "Pn."], ["8:00", ""]]
        started, finish = threading.Event(), threading.Event()
        downloads = []

        class SheetResponse:
            def __enter__(self):
                return self

            def __exit__(self, *_args):
                return False

            def read(self, _size):
                return b"Godz.,Pn.\n8:00,zajete\n"

        def download(*_args, **_kwargs):
            downloads.append(True)
            started.set()
            if not finish.wait(5):
                raise OSError("test timeout")
            return SheetResponse()

        with app_module._schedule_cache_lock:
            app_module._schedule_cache.update(rows=rows, updated_at=time.monotonic() - 150)
        with patch.object(app_module, "urlopen", side_effect=download):
            try:
                first = self.client.get("/api/schedule")
                self.assertTrue(started.wait(2))
                second = self.client.get("/api/schedule")
                self.assertEqual(first.get_json()["schedule"], rows)
                self.assertEqual(second.get_json()["schedule"], rows)
                self.assertEqual(len(downloads), 1)
            finally:
                finish.set()
                self.assertTrue(app_module._schedule_refresh_lock.acquire(timeout=5))
                app_module._schedule_refresh_lock.release()
        self.assertEqual(app_module._schedule_cache["rows"][1][1], "zajete")

    def test_schedule_refresh_failure_backs_off_but_booking_still_requires_google(self):
        rows = [["Godz.", "Pn."], ["8:00", ""]]
        with app_module._schedule_cache_lock:
            app_module._schedule_cache.update(rows=rows, updated_at=time.monotonic() - 150,
                                             retry_at=time.monotonic() + 30)
        with patch.object(app_module, "urlopen", side_effect=OSError("offline")) as download:
            preview = self.client.get("/api/schedule")
            self.assertEqual(preview.get_json()["schedule"], rows)
            download.assert_not_called()
            payload = self.valid_contact_payload()
            payload.update(selected_terms=["Pn. 8:00"], sessions_per_week_count=1)
            booking = self.client.post("/api/contact-messages", json=payload)
            self.assertEqual(booking.status_code, 503)
            self.assertEqual(self.contact_count(), 0)
            self.assertEqual(download.call_count, 1)

    def test_schedule_rejects_old_or_malformed_persisted_copies(self):
        cases = [
            {"rows": [["Godz.", "Pn."], ["8:00", ""]], "fetched_at": time.time() - 901},
            {"rows": [["Godz.", "Pn."], ["8:00"]], "fetched_at": time.time()},
            {"rows": [["Godz.", "Pn."], ["8:00", ""]], "fetched_at": float("nan")},
        ]
        for snapshot in cases:
            with self.subTest(snapshot=snapshot), patch.object(app_module, "get_schedule_snapshot", return_value=snapshot), \
                 patch.object(app_module, "urlopen", side_effect=OSError("offline")):
                response = self.client.get("/api/schedule")
                self.assertEqual(response.status_code, 502)

    def test_concurrent_cold_schedule_requests_share_one_google_download(self):
        started, finish = threading.Event(), threading.Event()
        results, failures = [], []

        class SheetResponse:
            def __enter__(self):
                started.set()
                if not finish.wait(5):
                    raise OSError("test timeout")
                return self

            def __exit__(self, *_args):
                return False

            def read(self, _size):
                return b"Godz.,Pn.\n8:00,\n"

        def read_schedule():
            try:
                with app.app_context():
                    results.append(app_module.schedule_rows())
            except Exception as error:
                failures.append(error)

        threads = [threading.Thread(target=read_schedule) for _ in range(4)]
        with patch.object(app_module, "urlopen", return_value=SheetResponse()) as download:
            try:
                for thread in threads:
                    thread.start()
                self.assertTrue(started.wait(2))
            finally:
                finish.set()
                for thread in threads:
                    thread.join(5)
            self.assertFalse(any(thread.is_alive() for thread in threads))
            self.assertFalse(failures)
            self.assertEqual(len(results), 4)
            self.assertEqual(download.call_count, 1)

    def test_cached_schedule_always_overlays_current_local_reservations(self):
        rows = [["Godz.", "Pn."], ["8:00", ""]]
        with app.app_context():
            app_module.save_schedule_snapshot(rows, time.time())
        payload = self.valid_contact_payload()
        payload.update(selected_terms=["Pn. 8:00"], sessions_per_week_count=1)
        with patch.object(app_module, "schedule_rows", return_value=rows):
            booking = self.client.post("/api/contact-messages", json=payload)
        self.assertEqual(booking.status_code, 201)
        with patch.object(app_module, "urlopen") as download:
            response = self.client.get("/api/schedule")
        self.assertEqual(response.get_json()["schedule"][1][1], "zarezerwowany")
        download.assert_not_called()

    def test_booking_rejects_a_term_that_google_changed_since_the_cached_preview(self):
        rows = [["Godz.", "Pn."], ["8:00", ""]]
        with app.app_context():
            app_module.save_schedule_snapshot(rows, time.time())

        class SheetResponse:
            def __enter__(self):
                return self

            def __exit__(self, *_args):
                return False

            def read(self, _size):
                return b"Godz.,Pn.\n8:00,zajete\n"

        payload = self.valid_contact_payload()
        payload.update(selected_terms=["Pn. 8:00"], sessions_per_week_count=1)
        with patch.object(app_module, "urlopen", return_value=SheetResponse()) as download:
            preview = self.client.get("/api/schedule")
            download.assert_not_called()
            booking = self.client.post("/api/contact-messages", json=payload)
            self.assertEqual(download.call_count, 1)
        self.assertEqual(preview.get_json()["schedule"][1][1], "")
        self.assertEqual(booking.status_code, 409)
        self.assertEqual(self.contact_count(), 0)

    def test_contact_form_reserves_a_selected_schedule_term(self):
        class SheetResponse:
            def __enter__(self):
                return self

            def __exit__(self, _type, _value, _traceback):
                return False

            def read(self, _size):
                return b"Godz.,Pn.,Wt.\n8:00,,zajete\n9:00,zajete,\n"

        payload = self.valid_contact_payload()
        payload.update({
            "selected_terms": ["Pn. 8:00"],
            "sessions_per_week_count": 1,
        })

        with patch.object(app_module, "urlopen", return_value=SheetResponse()):
            first = self.client.post("/api/contact-messages", json=payload)
            schedule = self.client.get("/api/schedule")
            second = self.client.post("/api/contact-messages", json=payload)

        self.assertEqual(first.status_code, 201)
        self.assertEqual(first.get_json()["reserved_terms"], ["Pn. 8:00"])
        self.assertEqual(schedule.status_code, 200)
        self.assertEqual(schedule.get_json()["schedule"][1][1], "zarezerwowany")
        self.assertEqual(second.status_code, 409)
        self.assertEqual(self.contact_count(), 1)

    def test_contact_form_allows_agreeing_remaining_weekly_terms(self):
        rows = [["Godz.", "Pn.", "Wt."], ["8:00", "", ""], ["9:00", "", ""]]
        cases = [
            (2, ["Pn. 8:00"]),
            (3, ["Wt. 8:00"]),
            (3, ["Pn. 9:00", "Wt. 9:00"]),
        ]
        for count, terms in cases:
            with self.subTest(count=count, terms=terms):
                payload = self.valid_contact_payload()
                payload.update({"selected_terms": terms, "sessions_per_week_count": count})
                with patch.object(app_module, "schedule_rows", return_value=rows):
                    response = self.client.post("/api/contact-messages", json=payload)
                self.assertEqual(response.status_code, 201, response.get_json())
                self.assertEqual(response.get_json()["reserved_terms"], terms)

        self.assertEqual(self.contact_count(), 3)
        self.assertEqual(self.reserved_terms(), ["Pn. 8:00", "Pn. 9:00", "Wt. 8:00", "Wt. 9:00"])

    def test_contact_form_reserves_two_or_three_weekly_terms(self):
        rows = [["Godz.", "Pn.", "Wt.", "Sr."], ["8:00", "", "", ""], ["9:00", "", "", ""]]
        cases = [
            (2, ["Pn. 8:00", "Wt. 8:00"]),
            (3, ["Pn. 9:00", "Wt. 9:00", "Sr. 9:00"]),
        ]
        for count, terms in cases:
            with self.subTest(count=count):
                payload = self.valid_contact_payload()
                payload.update({"selected_terms": terms, "sessions_per_week_count": count})
                with patch.object(app_module, "schedule_rows", return_value=rows):
                    response = self.client.post("/api/contact-messages", json=payload)
                self.assertEqual(response.status_code, 201, response.get_json())
                self.assertEqual(response.get_json()["reserved_terms"], terms)

        self.assertEqual(self.contact_count(), 2)
        self.assertEqual(len(self.reserved_terms()), 5)

    def test_contact_form_allows_manual_availability_for_multiple_weekly_sessions(self):
        for count in (2, 3):
            with self.subTest(count=count):
                payload = self.valid_contact_payload()
                payload.update({
                    "selected_terms": [],
                    "sessions_per_week_count": count,
                    "preferred_term": "Do uzgodnienia telefonicznie",
                })
                response = self.client.post("/api/contact-messages", json=payload)
                self.assertEqual(response.status_code, 201, response.get_json())
                self.assertEqual(response.get_json()["reserved_terms"], [])
                self.assertEqual(response.get_json()["message"]["preferred_term"], payload["preferred_term"])

        self.assertEqual(self.contact_count(), 2)
        self.assertEqual(self.reserved_terms(), [])

    def test_contact_form_allows_skipping_the_schedule_step(self):
        for count in (1, 2, 3):
            with self.subTest(count=count):
                payload = self.valid_contact_payload()
                payload.update({
                    "selected_terms": [],
                    "sessions_per_week_count": count,
                    "preferred_term": "",
                })
                with patch.object(app_module, "schedule_rows") as schedule:
                    response = self.client.post("/api/contact-messages", json=payload)
                schedule.assert_not_called()
                self.assertEqual(response.status_code, 201, response.get_json())
                self.assertEqual(response.get_json()["reserved_terms"], [])
                self.assertIsNone(response.get_json()["message"]["preferred_term"])

        self.assertEqual(self.contact_count(), 3)
        self.assertEqual(self.reserved_terms(), [])

    def test_contact_form_rejects_excess_terms_or_invalid_weekly_frequency(self):
        rows = [["Godz.", "Pn.", "Wt.", "Sr."], ["8:00", "", "", ""]]
        cases = [
            (1, ["Pn. 8:00", "Wt. 8:00"]),
            (2, ["Pn. 8:00", "Wt. 8:00", "Sr. 8:00"]),
            (0, ["Pn. 8:00"]),
            (4, ["Pn. 8:00"]),
            (None, ["Pn. 8:00"]),
        ]
        for count, terms in cases:
            with self.subTest(count=count):
                payload = self.valid_contact_payload()
                payload.update({"selected_terms": terms, "sessions_per_week_count": count})
                with patch.object(app_module, "schedule_rows", return_value=rows):
                    response = self.client.post("/api/contact-messages", json=payload)
                self.assertEqual(response.status_code, 400, response.get_json())

        self.assertEqual(self.contact_count(), 0)
        self.assertEqual(self.reserved_terms(), [])

    def test_contact_form_rolls_back_all_terms_when_one_has_been_reserved(self):
        rows = [["Godz.", "Pn.", "Wt.", "Sr."], ["8:00", "", "", ""]]
        payload = self.valid_contact_payload()
        payload.update({"selected_terms": ["Wt. 8:00"], "sessions_per_week_count": 1})
        with patch.object(app_module, "schedule_rows", return_value=rows):
            first = self.client.post("/api/contact-messages", json=payload)
            payload.update({
                "selected_terms": ["Pn. 8:00", "Wt. 8:00", "Sr. 8:00"],
                "sessions_per_week_count": 3,
            })
            response = self.client.post("/api/contact-messages", json=payload)

        self.assertEqual(first.status_code, 201)
        self.assertEqual(response.status_code, 409)
        self.assertEqual(self.contact_count(), 1)
        self.assertEqual(self.reserved_terms(), ["Wt. 8:00"])

    def test_enabled_calculators_require_login_and_validate_input(self):
        app_module.CALCULATORS_ENABLED = True

        unauthenticated = self.client.post(
            "/api/bernoulli",
            json={"p": 0.5, "n": 5, "k": [2]},
        )
        self.assertEqual(unauthenticated.status_code, 401)

        with app.app_context():
            create_user(
                email="student@example.com",
                display_name="Uczeń",
                password="bezpieczne-haslo",
            )

        login = self.client.post(
            "/api/auth/login",
            json={
                "email": "student@example.com",
                "password": "bezpieczne-haslo",
            },
        )
        token = login.get_json()["token"]
        headers = {"Authorization": f"Bearer {token}"}

        invalid = self.client.post(
            "/api/bernoulli",
            json={"p": 0.5, "n": 10000, "k": [2]},
            headers=headers,
        )
        valid = self.client.post(
            "/api/angle",
            json={"a1": 0, "a2": 1},
            headers=headers,
        )

        self.assertEqual(invalid.status_code, 400)
        self.assertEqual(valid.status_code, 200)

    def test_honeypot_does_not_write_to_database(self):
        payload = self.valid_contact_payload()
        payload["website"] = "https://spam.example"

        response = self.client.post("/api/contact-messages", json=payload)

        self.assertEqual(response.status_code, 201)
        self.assertEqual(self.contact_count(), 0)

    def test_contact_form_rejects_submission_that_is_too_fast(self):
        payload = self.valid_contact_payload()
        payload["form_started_at"] = int(time.time() * 1000)

        response = self.client.post("/api/contact-messages", json=payload)

        self.assertEqual(response.status_code, 429)
        self.assertEqual(self.contact_count(), 0)

    def test_public_contact_form_requires_phone_number(self):
        response = self.client.post(
            "/api/contact-messages",
            json={
                "contact": "",
                "preferred_term": "",
                "message": "",
                "form_started_at": int((time.time() - 5) * 1000),
                "website": "",
            },
        )

        self.assertEqual(response.status_code, 400)
        self.assertEqual(self.contact_count(), 0)

    def test_signup_preserves_optional_full_name_without_changing_phone_contact(self):
        payload = self.valid_contact_payload()
        response = self.client.post("/api/contact-messages", json={**payload, "full_name": "  Jan  Kowalski  "})
        self.assertEqual(response.status_code, 201)
        message = response.get_json()["message"]
        self.assertEqual(message["contact"], payload["contact"])
        self.assertEqual(message["message"], "Imię i nazwisko: Jan Kowalski\n" + payload["message"])
        with sqlite3.connect(TEST_DB) as connection:
            stored = connection.execute("SELECT message FROM contact_messages WHERE id = ?", (message["id"],)).fetchone()
        self.assertEqual(stored[0], message["message"])
        without_name = self.client.post("/api/contact-messages", json=payload)
        self.assertEqual(without_name.status_code, 201, "The new field is optional")
        self.assertEqual(without_name.get_json()["message"]["message"], payload["message"])
        too_long = self.client.post("/api/contact-messages", json={**payload, "full_name": "A" * 121})
        self.assertEqual(too_long.status_code, 400)
        self.assertEqual(self.contact_count(), 2)

    def test_incomplete_signup_is_a_separate_admin_category(self):
        payload = {
            "course": "Matura podstawowa",
            "sessions_per_week": "2",
            "contact": "",
            "preferred_term": "Wtorek po 16:00",
            "student_discord": "uczen123",
            "full_name": "Jan Kowalski",
            "selected_terms": ["Wt. 17:00"],
            "missing": ["contact"],
            "form_started_at": int((time.time() - 5) * 1000),
            "website": "",
        }
        response = self.client.post("/api/signup-attempts", json=payload)
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertEqual(self.reserved_terms(), [])
        with sqlite3.connect(TEST_DB) as connection:
            row = connection.execute(
                "SELECT origin, contact, preferred_term, message, created_at FROM contact_messages"
            ).fetchone()
        self.assertEqual(row[0], "failed_signup")
        self.assertEqual(row[1], "")
        self.assertEqual(row[2], "Wtorek po 16:00")
        self.assertIn("Brakujące lub błędne: numer telefonu", row[3])
        self.assertIn("Liczba zajęć w tygodniu: 2", row[3])
        self.assertIn("Discord ucznia: uczen123", row[3])
        self.assertIn("Imię i nazwisko: Jan Kowalski", row[3])
        self.assertTrue(row[4])

        self.assertEqual(self.client.get("/api/admin/contact-message-counts").status_code, 401)
        with app.app_context():
            admin = create_user("signup-admin@example.test", "Admin", "bezpieczne-haslo", role="admin")
            student = create_user("signup-student@example.test", "Uczeń", "bezpieczne-haslo")
            headers = {"Authorization": "Bearer " + app_module.create_auth_token(admin)}
            student_headers = {"Authorization": "Bearer " + app_module.create_auth_token(student)}
        self.assertEqual(self.client.get("/api/admin/contact-message-counts", headers=student_headers).status_code, 403)
        counts = self.client.get("/api/admin/contact-message-counts", headers=headers)
        self.assertEqual(counts.status_code, 200)
        self.assertEqual(counts.get_json()["counts"]["failed_signup"]["unread"], 1)
        self.assertEqual(counts.get_json()["counts"]["prospect"]["unread"], 0)
        failed = self.client.get("/api/admin/contact-messages?origin=failed_signup", headers=headers)
        prospects = self.client.get("/api/admin/contact-messages?origin=prospect", headers=headers)
        self.assertEqual(len(failed.get_json()["messages"]), 1)
        self.assertEqual(prospects.get_json()["messages"], [])

        submitted = self.client.post("/api/contact-messages", json=self.valid_contact_payload())
        self.assertEqual(submitted.status_code, 201)
        counts = self.client.get("/api/admin/contact-message-counts", headers=headers).get_json()["counts"]
        self.assertEqual(counts["prospect"]["unread"], 1)
        self.assertEqual(counts["failed_signup"]["unread"], 1)

    def test_incomplete_signup_rejects_empty_fast_and_honeypot_attempts(self):
        payload = {
            "course": "Matura podstawowa",
            "missing": ["contact"],
            "form_started_at": int((time.time() - 5) * 1000),
        }
        self.assertEqual(self.client.post("/api/signup-attempts", json={**payload, "course": ""}).status_code, 400)
        self.assertEqual(self.client.post("/api/signup-attempts", json={**payload, "missing": []}).status_code, 400)
        self.assertEqual(self.client.post("/api/signup-attempts", json={**payload, "form_started_at": int(time.time() * 1000)}).status_code, 400)
        self.assertEqual(self.client.post("/api/signup-attempts", json={**payload, "website": "spam"}).status_code, 201)
        self.assertEqual(self.contact_count(), 0)

    def test_public_contact_form_rejects_non_phone_contact(self):
        payload = self.valid_contact_payload()
        payload["contact"] = "test@example.com"

        response = self.client.post("/api/contact-messages", json=payload)

        self.assertEqual(response.status_code, 400)
        self.assertEqual(self.contact_count(), 0)

    def test_contact_form_is_rate_limited(self):
        payload = self.valid_contact_payload()

        for _ in range(5):
            response = self.client.post("/api/contact-messages", json=payload)
            self.assertEqual(response.status_code, 201)

        _rate_limit_buckets.clear()
        response = self.client.post("/api/contact-messages", json=payload)

        self.assertEqual(response.status_code, 429)
        self.assertEqual(self.contact_count(), 5)

    def test_oversized_request_is_rejected(self):
        response = self.client.post(
            "/api/contact-messages",
            json={
                "contact": "test@example.com",
                "message": "x" * 40000,
            },
        )

        self.assertEqual(response.status_code, 413)

    def test_api_security_headers_are_present(self):
        response = self.client.get("/api/health")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers.get("Cache-Control"), "no-store, max-age=0")
        self.assertEqual(response.headers.get("X-Content-Type-Options"), "nosniff")
        self.assertEqual(response.headers.get("X-Frame-Options"), "DENY")
        self.assertEqual(response.headers.get("Referrer-Policy"), "no-referrer")
        self.assertEqual(
            response.headers.get("Permissions-Policy"),
            "camera=(), microphone=(), geolocation=()",
        )
        self.assertEqual(
            response.headers.get("Strict-Transport-Security"),
            "max-age=31536000; includeSubDomains",
        )

    def test_large_json_responses_are_compressed(self):
        payload = self.valid_contact_payload()
        payload["message"] = "x" * 2000

        response = self.client.post(
            "/api/contact-messages",
            json=payload,
            headers={"Accept-Encoding": "gzip"},
        )
        decoded = json.loads(gzip.decompress(response.data))

        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.headers.get("Content-Encoding"), "gzip")
        self.assertEqual(decoded["message"]["contact"], "+48 501 234 567")

    def test_public_contact_form_cannot_spoof_parent_origin(self):
        payload = self.valid_contact_payload()
        payload["origin"] = "parent"
        payload["user_id"] = 123

        response = self.client.post("/api/contact-messages", json=payload)

        self.assertEqual(response.status_code, 201)

        with sqlite3.connect(TEST_DB) as connection:
            row = connection.execute(
                "SELECT origin, user_id FROM contact_messages"
            ).fetchone()

        self.assertEqual(row, ("prospect", None))

    def test_parent_message_requires_valid_token_and_is_assigned_to_student(self):
        with app.app_context():
            student = create_user(
                email="parent-message-student",
                display_name="Uczeń Testowy",
                password="bezpieczne-haslo",
                level="egzamin_osmoklasisty",
            )
            _access, token = create_parent_access_token(student["id"])

        invalid = self.client.post(
            "/api/parent/messages",
            json={"token": "nieprawidlowy-token", "message": "Pytanie"},
        )
        valid = self.client.post(
            "/api/parent/messages",
            json={"token": token, "message": "Czy można przełożyć zajęcia?"},
        )

        self.assertEqual(invalid.status_code, 401)
        self.assertEqual(valid.status_code, 201)

        with sqlite3.connect(TEST_DB) as connection:
            row = connection.execute(
                "SELECT contact, message, origin, user_id FROM contact_messages"
            ).fetchone()

        self.assertEqual(row[0], "Rodzic ucznia: Uczeń Testowy")
        self.assertEqual(row[1], "Czy można przełożyć zajęcia?")
        self.assertEqual(row[2], "parent")
        self.assertEqual(row[3], student["id"])

    def test_pageviews_are_aggregated_and_visible_only_to_admin(self):
        pageview = {
            "path": "/index.html",
            "visitor_id": "visitor-00000001",
            "session_id": "session-00000001",
            "referrer_host": "",
            "device_type": "desktop",
            "utm_source": "facebook",
            "utm_medium": "community",
            "utm_campaign": "rekrutacja_2026_27",
            "utm_content": "grupy_rodzicow",
            "utm_landing_path": "/zapisy.html",
        }
        headers = {
            "Origin": "https://deltasigma.pl",
            "User-Agent": "Mozilla/5.0",
        }

        first = self.client.post("/api/analytics/pageview", json=pageview, headers=headers)
        second = self.client.post("/api/analytics/pageview", json=pageview, headers=headers)
        another_visitor = self.client.post(
            "/api/analytics/pageview",
            json={
                **pageview,
                "visitor_id": "visitor-00000002",
                "path": "/zadania.html",
                "device_type": "mobile",
            },
            headers=headers,
        )
        unauthorized = self.client.get("/api/admin/analytics?days=7")

        self.assertEqual(first.status_code, 201)
        self.assertEqual(second.status_code, 201)
        self.assertEqual(another_visitor.status_code, 201)
        self.assertEqual(unauthorized.status_code, 401)

        with app.app_context():
            create_user(
                email="admin@example.com",
                display_name="Administrator",
                password="bezpieczne-haslo",
                role="admin",
                level=None,
            )

        login = self.client.post(
            "/api/auth/login",
            json={
                "email": "admin@example.com",
                "password": "bezpieczne-haslo",
            },
        )
        token = login.get_json()["token"]
        admin_pageview = self.client.post(
            "/api/analytics/pageview",
            json={
                **pageview,
                "visitor_id": "admin-visitor-0001",
                "session_id": "admin-session-0001",
            },
            headers={
                **headers,
                "Authorization": f"Bearer {token}",
            },
        )
        response = self.client.get(
            "/api/admin/analytics?days=7",
            headers={"Authorization": f"Bearer {token}"},
        )
        data = response.get_json()

        self.assertEqual(admin_pageview.status_code, 204)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(data["overview"]["views"], 3)
        self.assertEqual(data["overview"]["visitors"], 2)
        self.assertEqual(data["overview"]["sessions"], 1)
        self.assertEqual(data["pages"][0]["path"], "/")
        self.assertEqual(data["pages"][0]["views"], 2)
        self.assertEqual(data["campaigns"][0]["source"], "facebook")
        self.assertEqual(data["campaigns"][0]["content"], "grupy_rodzicow")
        self.assertEqual(data["campaigns"][0]["clicks"], 1)

    def test_bots_and_foreign_origins_do_not_write_analytics(self):
        pageview = {
            "path": "/",
            "visitor_id": "visitor-00000001",
            "session_id": "session-00000001",
            "device_type": "desktop",
        }

        bot = self.client.post(
            "/api/analytics/pageview",
            json=pageview,
            headers={
                "Origin": "https://deltasigma.pl",
                "User-Agent": "ExampleBot/1.0",
            },
        )
        foreign = self.client.post(
            "/api/analytics/pageview",
            json=pageview,
            headers={
                "Origin": "https://spam.example",
                "User-Agent": "Mozilla/5.0",
            },
        )

        self.assertEqual(bot.status_code, 204)
        self.assertEqual(foreign.status_code, 204)

        with sqlite3.connect(TEST_DB) as connection:
            count = connection.execute(
                "SELECT SUM(page_views) FROM site_analytics_daily"
            ).fetchone()[0]

        self.assertIsNone(count)

    def test_analytics_without_origin_is_ignored(self):
        response = self.client.post(
            "/api/analytics/pageview",
            json={
                "path": "/",
                "visitor_id": "visitor-without-origin",
                "session_id": "session-without-origin",
                "device_type": "desktop",
            },
            headers={"User-Agent": "Mozilla/5.0"},
        )

        self.assertEqual(response.status_code, 204)

        with sqlite3.connect(TEST_DB) as connection:
            count = connection.execute(
                "SELECT SUM(page_views) FROM site_analytics_daily"
            ).fetchone()[0]

        self.assertIsNone(count)

    def test_logout_and_password_reset_revoke_bearer_tokens(self):
        with app.app_context():
            student = create_user(
                email="revoke@example.com",
                display_name="Uczeń",
                password="bezpieczne-haslo",
            )

        first_login = self.client.post(
            "/api/auth/login",
            json={"email": student["email"], "password": "bezpieczne-haslo"},
        )
        first_headers = {
            "Authorization": f"Bearer {first_login.get_json()['token']}"
        }

        self.assertEqual(
            self.client.get("/api/progress/me", headers=first_headers).status_code,
            200,
        )
        self.client.post("/api/auth/logout", headers=first_headers)
        self.assertEqual(
            self.client.get("/api/progress/me", headers=first_headers).status_code,
            401,
        )

        second_login = self.client.post(
            "/api/auth/login",
            json={"email": student["email"], "password": "bezpieczne-haslo"},
        )
        second_headers = {
            "Authorization": f"Bearer {second_login.get_json()['token']}"
        }

        with app.app_context():
            app_module.reset_user_password(student["id"], "nowe-bezpieczne-haslo")

        self.assertEqual(
            self.client.get("/api/progress/me", headers=second_headers).status_code,
            401,
        )

    def test_training_result_requires_started_attempt(self):
        with app.app_context():
            student = create_user(
                email="training@example.com",
                display_name="Uczeń Testowy",
                password="bezpieczne-haslo",
            )

        login = self.client.post(
            "/api/auth/login",
            json={"email": student["email"], "password": "bezpieczne-haslo"},
        )
        headers = {"Authorization": f"Bearer {login.get_json()['token']}"}
        response = self.client.post(
            "/api/speed-training/results",
            headers=headers,
            json={
                "attempt_token": "",
                "level": "mp",
                "topic": "all",
                "difficulty": "mixed",
                "round_seconds": 120,
                "correct_count": 10000,
                "mistake_count": 0,
                "best_streak": 10000,
            },
        )

        self.assertEqual(response.status_code, 400)

        with sqlite3.connect(TEST_DB) as connection:
            count = connection.execute(
                "SELECT COUNT(*) FROM speed_training_results"
            ).fetchone()[0]

        self.assertEqual(count, 0)

    def test_training_saves_low_accuracy_round_without_weakening_attempt_checks(self):
        with app.app_context():
            student = create_user("low-accuracy@example.test", "Training QA", "bezpieczne-haslo")
        login = self.client.post("/api/auth/login", json={
            "email": student["email"], "password": "bezpieczne-haslo"})
        headers = {"Authorization": f"Bearer {login.get_json()['token']}"}
        params = {"level": "mp", "topic": "formulas-v1-all", "difficulty": "mixed", "round_seconds": 120}
        attempt = self.client.post("/api/speed-training/attempts", headers=headers, json=params)
        self.assertEqual(attempt.status_code, 201)
        result = {**params, "attempt_token": attempt.get_json()["attempt_token"],
                  "correct_count": 1, "mistake_count": 5, "best_streak": 1, "average_time_seconds": 2}
        # A genuine completed round can have more mistakes than correct answers.
        with patch("app.time.time", return_value=time.time() + 121):
            impossible = self.client.post("/api/speed-training/results", headers=headers,
                                          json={**result, "mistake_count": 10000})
            self.assertEqual(impossible.status_code, 400)
            saved = self.client.post("/api/speed-training/results", headers=headers, json=result)
            self.assertEqual(saved.status_code, 201, saved.get_json())
            reused = self.client.post("/api/speed-training/results", headers=headers, json=result)
            self.assertEqual(reused.status_code, 400)
        with sqlite3.connect(TEST_DB) as connection:
            counts = connection.execute("SELECT correct_count, mistake_count FROM speed_training_results").fetchall()
        self.assertEqual(counts, [(1, 5)])

    def test_progress_rejects_external_task_reference(self):
        with app.app_context():
            student = create_user(
                email="progress@example.com",
                display_name="Uczeń",
                password="bezpieczne-haslo",
            )

        login = self.client.post(
            "/api/auth/login",
            json={"email": student["email"], "password": "bezpieczne-haslo"},
        )
        headers = {"Authorization": f"Bearer {login.get_json()['token']}"}
        response = self.client.post(
            "/api/progress",
            headers=headers,
            json={
                "task_id": "https://attacker.example/tasks.json:image.png",
                "source_id": "https://attacker.example/tasks.json",
                "file": "image.png",
                "result": "good",
            },
        )

        self.assertEqual(response.status_code, 400)

    def test_course_progress_is_saved_and_available_immediately(self):
        with app.app_context():
            student = create_user(
                email="course-progress@example.com",
                display_name="Uczeń",
                password="bezpieczne-haslo",
                level="egzamin_osmoklasisty",
            )

        login = self.client.post(
            "/api/auth/login",
            json={"email": student["email"], "password": "bezpieczne-haslo"},
        )
        headers = {"Authorization": f"Bearer {login.get_json()['token']}"}
        source_id = "zadania/kurs/eo/lekcja_1/lekcja_1_odczytywanie_danych_i_procenty.json"
        task = {
            "task_id": f"{source_id}:zd_1.png",
            "source_id": source_id,
            "file": "zd_1.png",
            "topic": "Procenty",
            "result": "good",
            "earned_points": 1,
            "max_points": 1,
        }

        saved = self.client.post("/api/progress", headers=headers, json=task)
        progress = self.client.get("/api/progress/me", headers=headers)
        progress_data = progress.get_json()

        self.assertEqual(saved.status_code, 201)
        self.assertEqual(progress.status_code, 200)
        self.assertEqual(len(progress_data["progress"]), 1)
        self.assertEqual(progress_data["progress"][0]["task_id"], task["task_id"])
        self.assertEqual(progress_data["progress"][0]["level"], "egzamin_osmoklasisty")

    def test_student_can_read_own_review_history(self):
        with app.app_context():
            student = create_user(
                email="review-history@example.com",
                display_name="Uczeń",
                password="bezpieczne-haslo",
                level="egzamin_osmoklasisty",
            )

        unauthenticated = self.client.get("/api/review-tasks/me")
        login = self.client.post(
            "/api/auth/login",
            json={"email": student["email"], "password": "bezpieczne-haslo"},
        )
        headers = {"Authorization": f"Bearer {login.get_json()['token']}"}
        source_id = "zadania/kurs/eo/lekcja_1/lekcja_1_odczytywanie_danych_i_procenty.json"
        task = {
            "task_id": f"{source_id}:zd_1.png",
            "source_id": source_id,
            "file": "zd_1.png",
            "topic": "Procenty",
            "course_part": "praca_domowa",
        }

        created = self.client.post("/api/review-tasks", headers=headers, json=task)
        response = self.client.get("/api/review-tasks/me", headers=headers)
        data = response.get_json()

        self.assertEqual(unauthenticated.status_code, 401)
        self.assertEqual(created.status_code, 201)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(data["review_tasks"]), 1)
        self.assertEqual(data["review_tasks"][0]["task_id"], task["task_id"])

    def test_course_assets_require_login_and_assigned_level(self):
        path = "/api/course-assets/eo/lekcja_1/lekcja_1_odczytywanie_danych_i_procenty.json"
        unauthenticated = self.client.get(path)

        with app.app_context():
            student = create_user(
                email="course@example.com",
                display_name="Uczeń",
                password="bezpieczne-haslo",
                level="egzamin_osmoklasisty",
            )

        login = self.client.post(
            "/api/auth/login",
            json={"email": student["email"], "password": "bezpieczne-haslo"},
        )
        headers = {"Authorization": f"Bearer {login.get_json()['token']}"}
        assigned = self.client.get(path, headers=headers)
        other_level = self.client.get(
            "/api/course-assets/mp/zadania_kurs_mp.json",
            headers=headers,
        )

        self.assertEqual(unauthenticated.status_code, 401)
        self.assertEqual(assigned.status_code, 200)
        self.assertEqual(other_level.status_code, 403)
        self.assertEqual(
            [task["taskNumber"] for task in assigned.get_json()],
            ["1", "2.1", "2.2", "3", "4.1", "4.2", "5.1", "5.2", "6.1", "6.2", "7.1", "7.2"],
        )
        assigned.close()

    def test_admin_can_preview_courses_without_level_assignment(self):
        with app.app_context():
            admin = create_user(
                "course-admin@example.test", "Admin", "bezpieczne-haslo", role="admin"
            )
            headers = {"Authorization": "Bearer " + app_module.create_auth_token(admin)}
        for folder, manifest in [
            ("eo/lekcja_1", "lekcja_1_odczytywanie_danych_i_procenty.json"),
            ("mp/lekcja_1", "lekcja_1_potegi_i_pierwiastki.json"),
            ("mp/lekcja_2", "lekcja_2_logarytmy.json"),
        ]:
            root = f"/api/course-assets/{folder}/"
            with self.subTest(folder=folder):
                with self.client.get(root + manifest, headers=headers) as response:
                    self.assertEqual(response.status_code, 200)
                    parts = {task["coursePart"] for task in response.get_json()}
                    self.assertIn("zadania", parts)
                    self.assertIn("praca_domowa", parts)
                with self.client.get(root + "1.png", headers=headers) as response:
                    self.assertEqual(response.status_code, 200)
        with tempfile.TemporaryDirectory() as assets:
            os.makedirs(os.path.join(assets, "mr"))
            with open(os.path.join(assets, "mr", "lesson.json"), "w") as fixture:
                json.dump([{"file":"1.png", "coursePart":"zadania"}], fixture)
            with patch.object(app_module, "COURSE_ASSET_ROOT", assets):
                with self.client.get("/api/course-assets/mr/lesson.json", headers=headers) as response:
                    self.assertEqual(response.status_code, 200)
                    self.assertEqual(len(response.get_json()), 1)

    def test_mp_student_can_load_first_lesson_and_images(self):
        path = "/api/course-assets/mp/lekcja_1/lekcja_1_potegi_i_pierwiastki.json"
        self.assertEqual(self.client.get(path).status_code, 401)

        with app.app_context():
            student = create_user(
                email="mp-course@example.com",
                display_name="Test MP",
                password="bezpieczne-haslo",
                level="matura_podstawowa",
            )

        login = self.client.post(
            "/api/auth/login",
            json={"email": student["email"], "password": "bezpieczne-haslo"},
        )
        headers = {"Authorization": f"Bearer {login.get_json()['token']}"}
        session_response = self.client.get("/api/auth/me", headers=headers)
        self.assertEqual(session_response.get_json()["user"]["level"], "matura_podstawowa")

        with self.client.get(path, headers=headers) as response:
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.headers["Cache-Control"], "private, no-store")
            tasks = response.get_json()
            self.assertEqual(len(tasks), 11)
            self.assertEqual(sum(task["coursePart"] == "praca_domowa" for task in tasks), 11)

        with self.client.get("/api/course-assets/mp/lekcja_1/zd1.png", headers=headers) as image:
            self.assertEqual(image.status_code, 200)
            self.assertEqual(image.mimetype, "image/png")

        self.assertEqual(self.client.get(
            "/api/course-assets/eo/lekcja_1/lekcja_1_odczytywanie_danych_i_procenty.json",
            headers=headers,
        ).status_code, 403)

        with tempfile.TemporaryDirectory() as empty_assets:
            with patch.object(app_module, "COURSE_ASSET_ROOT", empty_assets):
                missing = self.client.get(path, headers=headers)
        self.assertEqual(missing.status_code, 404)
        self.assertEqual(missing.mimetype, "application/json")
        self.assertEqual(missing.headers["Cache-Control"], "private, no-store")

    def test_mp_student_can_load_second_lesson_and_save_revision(self):
        source_id = "zadania/kurs/mp/lekcja_2/lekcja_2_logarytmy.json"
        path = "/api/course-assets/mp/lekcja_2/lekcja_2_logarytmy.json"
        self.assertEqual(self.client.get(path).status_code, 401)
        with app.app_context():
            student = create_user(
                email="mp-lesson2@example.com",
                display_name="Test MP",
                password="bezpieczne-haslo",
                level="matura_podstawowa",
            )
        login = self.client.post(
            "/api/auth/login",
            json={"email": student["email"], "password": "bezpieczne-haslo"},
        )
        headers = {"Authorization": f"Bearer {login.get_json()['token']}"}
        with self.client.get(path, headers=headers) as response:
            self.assertEqual(response.status_code, 200)
            tasks = response.get_json()
            self.assertEqual(len(tasks), 18)
            self.assertEqual(sum(t["coursePart"] == "praca_domowa" for t in tasks), 14)
            self.assertEqual(sum(t["coursePart"] == "zadania_powtorkowe" for t in tasks), 4)
        for file in ["zd12.png", "zd13.png", "zd14.png", "zp1.png", "zp4.png"]:
            with self.client.get(f"/api/course-assets/mp/lekcja_2/{file}", headers=headers) as response:
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.mimetype, "image/png")
        task = {
            "task_id": f"{source_id}:zp1.png", "source_id": source_id, "file": "zp1.png",
            "category": "kurs", "topic": "potęgi i pierwiastki", "result": "good",
            "earned_points": 1, "max_points": 1, "course_part": "zadania_powtorkowe",
        }
        self.assertEqual(self.client.post("/api/progress", headers=headers, json=task).status_code, 201)
        progress = self.client.get("/api/progress/me", headers=headers).get_json()["progress"]
        self.assertEqual(len(progress), 1)
        self.assertEqual(progress[0]["task_id"], task["task_id"])
        self.assertEqual(self.client.post("/api/review-tasks", headers=headers, json=task).status_code, 201)
        review = self.client.get("/api/review-tasks/me", headers=headers).get_json()["review_tasks"]
        self.assertEqual(review[0]["course_part"], "zadania_powtorkowe")

    def test_admin_bulk_review_resolution_preserves_progress_and_other_students(self):
        with app.app_context():
            student = create_user("review-bulk@example.test", "Uczeń testowy", "test-password")
            other = create_user("review-other@example.test", "Inny uczeń", "test-password")
            admin = create_user("review-admin@example.test", "Admin", "test-password", role="admin")
            sh, oh, ah = ({"Authorization": "Bearer " + app_module.create_auth_token(user)}
                          for user in (student, other, admin))

        source = "zadania/kurs/mp/lekcja_3/lekcja_3_wzory_skroconego_mnozenia.json"

        def review(file, headers):
            task = {"task_id": f"{source}:{file}", "source_id": source, "file": file,
                    "course_part": "praca_domowa", "result": "good"}
            response = self.client.post("/api/review-tasks", headers=headers, json=task)
            self.assertEqual(response.status_code, 201, response.get_json())
            return response.get_json()["review_task"]["id"], task

        first, task = review("zd5.png", sh)
        second, _ = review("zd6.png", sh)
        foreign, _ = review("zd5.png", oh)
        new, _ = review("zd7.png", sh)
        self.assertEqual(self.client.post("/api/progress", headers=sh, json=task).status_code, 201)
        endpoint = f"/api/admin/students/{student['id']}/review-tasks"
        request_body = {"resolve_ids": [first, first, second, foreign]}
        self.assertEqual(self.client.patch(endpoint, json=request_body).status_code, 401)
        self.assertEqual(self.client.patch(endpoint, headers=sh, json=request_body).status_code, 403)
        for ids in ([], [True], [first, "2"], [-1], [2**63], [first] * 1001):
            self.assertEqual(self.client.patch(endpoint, headers=ah, json={"resolve_ids": ids}).status_code, 400)
        self.assertEqual(self.client.patch(f"/api/admin/students/{admin['id']}/review-tasks",
                                           headers=ah, json=request_body).status_code, 404)

        response = self.client.patch(endpoint, headers=ah, json=request_body)
        self.assertEqual(response.status_code, 200, response.get_json())
        self.assertEqual(response.get_json()["resolved_count"], 2)
        self.assertEqual([item["id"] for item in response.get_json()["review_tasks"]], [new])
        self.assertEqual(self.client.patch(endpoint, headers=ah, json=request_body).get_json()["resolved_count"], 0)
        self.assertEqual([item["id"] for item in self.client.get("/api/review-tasks/me", headers=oh)
                          .get_json()["review_tasks"]], [foreign])
        self.assertEqual([item["task_id"] for item in self.client.get("/api/progress/me", headers=sh)
                          .get_json()["progress"]], [task["task_id"]])
        with sqlite3.connect(TEST_DB) as connection:
            preserved = connection.execute("SELECT is_resolved, resolved_at FROM task_review_items WHERE id = ?",
                                           (first,)).fetchone()
        self.assertEqual(preserved[0], 1)
        self.assertTrue(preserved[1])

    def test_admin_can_reset_only_selected_course_tasks(self):
        with app.app_context():
            student = create_user(
                "reset-progress@example.test", "Gabrysia Szubert", "bezpieczne-haslo",
                level="matura_podstawowa",
            )
            admin = create_user(
                "reset-progress-admin@example.test", "Admin", "bezpieczne-haslo",
                role="admin",
            )
            student_headers = {"Authorization": "Bearer " + app_module.create_auth_token(student)}
            admin_headers = {"Authorization": "Bearer " + app_module.create_auth_token(admin)}

        source = "zadania/kurs/mp/lekcja_3/lekcja_3_wzory_skroconego_mnozenia.json"

        for file_name in ("zd5.png", "zd6.png", "zd7.png"):
            task = {
                "source_id": source,
                "file": file_name,
                "task_id": f"{source}:{file_name}",
                "result": "good",
                "course_part": "praca_domowa",
            }
            self.assertEqual(
                self.client.post("/api/progress", headers=student_headers, json=task).status_code,
                201,
            )

        review_task = {
            "source_id": source,
            "file": "zd7.png",
            "task_id": f"{source}:zd7.png",
            "course_part": "praca_domowa",
        }
        self.assertEqual(
            self.client.post("/api/review-tasks", headers=student_headers, json=review_task).status_code,
            201,
        )
        endpoint = f"/api/admin/students/{student['id']}/progress"
        reset_payload = {"source_id": source, "files": ["zd6.png", "zd7.png"]}

        self.assertEqual(
            self.client.delete(endpoint, headers=student_headers, json=reset_payload).status_code,
            403,
        )
        reset = self.client.delete(endpoint, headers=admin_headers, json=reset_payload)

        self.assertEqual(reset.status_code, 200)
        self.assertEqual(reset.get_json()["deleted"], {"progress": 2, "review_tasks": 1})
        remaining = self.client.get("/api/progress/me", headers=student_headers).get_json()["progress"]
        self.assertEqual([item["file"] for item in remaining], ["zd5.png"])
        self.assertEqual(
            self.client.get("/api/review-tasks/me", headers=student_headers).get_json()["review_tasks"],
            [],
        )
        invalid = self.client.delete(
            endpoint,
            headers=admin_headers,
            json={"source_id": source, "files": ["nie-istnieje.png"]},
        )
        self.assertEqual(invalid.status_code, 400)

    def test_remembered_auth_expires_after_three_hundred_days(self):
        with app.app_context():
            student = create_user("remember@example.test", "Remember", "bezpieczne-haslo")
            now = time.time()
            with patch("time.time", return_value=now):
                ordinary = app_module.create_auth_token(student)
                remembered = app_module.create_auth_token(student, remember=True)
            with patch("time.time", return_value=now + 2 * 86400):
                self.assertIsNone(app_module.user_from_token(ordinary))
            with patch("time.time", return_value=now + 299 * 86400):
                self.assertEqual(app_module.user_from_token(remembered)["id"], student["id"])
            with patch("time.time", return_value=now + 301 * 86400):
                self.assertIsNone(app_module.user_from_token(remembered))
            login = self.client.post("/api/auth/login", json={
                "email":student["email"], "password":"bezpieczne-haslo", "remember":True
            })
            signed = app_module.auth_serializer().loads(login.get_json()["token"])
            self.assertIs(signed["remember"], True)
            self.assertIn("Expires=", login.headers.get("Set-Cookie", ""))
            app_module.revoke_user_auth(student["id"])
            self.assertIsNone(app_module.user_from_token(remembered))

    def test_only_admin_can_enable_full_course_and_revoke_access(self):
        with app.app_context():
            student = create_user("access@example.test", "Access", "bezpieczne-haslo")
            other = create_user("other@example.test", "Other", "bezpieczne-haslo")
            admin = create_user("admin-access@example.test", "Admin", "bezpieczne-haslo", role="admin")
            student_headers = {"Authorization": "Bearer " + app_module.create_auth_token(student)}
            other_headers = {"Authorization": "Bearer " + app_module.create_auth_token(other)}
            admin_headers = {"Authorization": "Bearer " + app_module.create_auth_token(admin)}
        root = "/api/course-assets/mp/lekcja_1/"
        manifest = root + "lekcja_1_potegi_i_pierwiastki.json"
        endpoint = f"/api/admin/students/{student['id']}"
        self.assertIs(self.client.get("/api/auth/me", headers=student_headers).get_json()["user"]["full_course_access"], False)
        self.assertEqual(self.client.get(root + "1.png", headers=student_headers).status_code, 403)
        self.assertEqual(self.client.get(root + "lekcja_1_potegi_i_pierwiastki.pdf", headers=student_headers).status_code, 403)
        self.assertEqual(len(self.client.get(manifest, headers=student_headers).get_json()), 11)
        self.assertEqual(self.client.patch(endpoint, headers=student_headers, json={"full_course_access": True}).status_code, 403)
        self.assertEqual(self.client.patch(endpoint, headers=admin_headers, json={"full_course_access": "true"}).status_code, 400)
        updated = self.client.patch(endpoint, headers=admin_headers, json={"full_course_access": True})
        self.assertIs(updated.get_json()["student"]["full_course_access"], True)
        with self.client.get(manifest, headers=student_headers) as response:
            self.assertEqual(len(response.get_json()), 29)
        with self.client.get(root + "1.png", headers=student_headers) as response:
            self.assertEqual(response.status_code, 200)
        self.assertEqual(self.client.get(root + "1.png", headers=other_headers).status_code, 403)
        source = "zadania/kurs/mp/lekcja_1/lekcja_1_potegi_i_pierwiastki.json"
        task = {"source_id":source, "file":"1.png", "task_id":source+":1.png", "result":"bad", "course_part":"praca_domowa"}
        self.assertEqual(self.client.post("/api/progress", headers=student_headers, json=task).status_code, 201)
        self.client.patch(endpoint, headers=admin_headers, json={"full_course_access":False})
        self.assertEqual(self.client.get(root + "1.png", headers=student_headers).status_code, 403)
        self.assertEqual(self.client.post("/api/progress", headers=student_headers, json=task).status_code, 400)
        self.assertEqual(self.client.post("/api/review-tasks", headers=student_headers, json=task).status_code, 400)
        with self.client.get(root + "zd1.png", headers=student_headers) as response:
            self.assertEqual(response.status_code, 200)

    def test_mp_lesson9_assets_access_and_teacher_review(self):
        with app.app_context():
            student = create_user("quadratic-student", "MP", "test-password")
            full = create_user("quadratic-full", "MP full", "test-password")
            other = create_user("quadratic-eo", "EO", "test-password", level="egzamin_osmoklasisty")
            admin = create_user("quadratic-admin", "Admin", "test-password", role="admin")
            app_module.update_student(full["id"], {"full_course_access": True})
            sh, fh, oh, ah = ({"Authorization": "Bearer " + app_module.create_auth_token(user)}
                              for user in (student, full, other, admin))
        root = "/api/course-assets/mp/lekcja_9/"
        source = "zadania/kurs/mp/lekcja_9/lekcja_9_funkcja_kwadratowa.json"
        manifest = root + "lekcja_9_funkcja_kwadratowa.json"
        self.assertEqual(self.client.get(manifest).status_code, 401)
        self.assertEqual(self.client.get(manifest, headers=oh).status_code, 403)
        limited = self.client.get(manifest, headers=sh)
        self.assertEqual(limited.status_code, 200)
        self.assertEqual(len(limited.get_json()), 34)
        self.assertTrue(all(task["coursePart"] != "zadania" for task in limited.get_json()))
        for headers in (fh, ah):
            self.assertEqual(len(self.client.get(manifest, headers=headers).get_json()), 90)
        for file in ("1.1.webp", "info_1.webp", "lekcja_9_funkcja_kwadratowa.pdf"):
            self.assertEqual(self.client.get(root + file, headers=sh).status_code, 403)
            with self.client.get(root + file, headers=fh) as response:
                self.assertEqual(response.status_code, 200)
        for file in ("zd1.webp", "zd4.1.webp", "info_zd4.webp", "zp1.webp", "zd19.4.webp", "info_zd19.webp"):
            with self.client.get(root + file, headers=sh) as response:
                self.assertEqual(response.status_code, 200)
        task = {"source_id": source, "task_id": source + ":zp1.webp", "file": "zp1.webp",
                "result": "good", "earned_points": 2, "max_points": 2,
                "submitted_answer": "Rozwiązanie wysłane na Discordzie."}
        response = self.client.post("/api/progress", headers=sh, json=task)
        self.assertEqual(response.status_code, 201)
        pending = response.get_json()["progress"]
        self.assertTrue(pending["teacher_review_pending"])
        self.assertIsNone(pending["earned_points"])
        graded = self.client.patch(f"/api/admin/progress/{pending['id']}/score", headers=ah, json={"earned_points": 2})
        self.assertEqual(graded.status_code, 200)
        self.assertEqual(graded.get_json()["progress"]["earned_points"], 2)
        forbidden = {**task, "task_id": source + ":1.1.webp", "file": "1.1.webp"}
        self.assertEqual(self.client.post("/api/progress", headers=sh, json=forbidden).status_code, 400)

    def test_mp_lesson10_assets_access_and_teacher_review(self):
        with app.app_context():
            student = create_user("optimization-student", "MP", "test-password")
            full = create_user("optimization-full", "MP full", "test-password")
            other = create_user("optimization-eo", "EO", "test-password", level="egzamin_osmoklasisty")
            admin = create_user("optimization-admin", "Admin", "test-password", role="admin")
            app_module.update_student(full["id"], {"full_course_access": True})
            sh, fh, oh, ah = ({"Authorization": "Bearer " + app_module.create_auth_token(user)}
                              for user in (student, full, other, admin))
        root = "/api/course-assets/mp/lekcja_10/"
        source = "zadania/kurs/mp/lekcja_10/lekcja_10_optymalizacja.json"
        manifest = root + "lekcja_10_optymalizacja.json"
        self.assertEqual(self.client.get(manifest).status_code, 401)
        self.assertEqual(self.client.get(manifest, headers=oh).status_code, 403)
        limited = self.client.get(manifest, headers=sh)
        self.assertEqual(limited.status_code, 200)
        self.assertEqual(len(limited.get_json()), 16)
        self.assertTrue(all(task["coursePart"] != "zadania" for task in limited.get_json()))
        self.assertIn("no-store", limited.headers.get("Cache-Control", ""))
        for headers in (fh, ah):
            self.assertEqual(len(self.client.get(manifest, headers=headers).get_json()), 29)
        for file in ("1.webp", "4.webp", "13.webp", "lekcja_10_optymalizacja.pdf"):
            self.assertEqual(self.client.get(root + file, headers=sh).status_code, 403)
            with self.client.get(root + file, headers=fh) as response:
                self.assertEqual(response.status_code, 200)
        for file in ("zd1.webp", "zd2.webp", "zd3.webp", "zd10.webp", "zp1.webp", "zp6.webp"):
            with self.client.get(root + file, headers=sh) as response:
                self.assertEqual(response.status_code, 200)
        task = {"source_id": source, "task_id": source + ":13.webp", "file": "13.webp",
                "result": "good", "earned_points": 3, "max_points": 3,
                "submitted_answer": "Rozwiązanie wysłane na Discordzie."}
        self.assertEqual(self.client.post("/api/progress", headers=sh, json=task).status_code, 400)
        response = self.client.post("/api/progress", headers=fh, json=task)
        self.assertEqual(response.status_code, 201)
        pending = response.get_json()["progress"]
        self.assertTrue(pending["teacher_review_pending"])
        self.assertIsNone(pending["earned_points"])
        self.assertEqual(pending["max_points"], 3)
        self.assertEqual(self.client.patch(f"/api/admin/progress/{pending['id']}/score", headers=ah,
                         json={"earned_points": 4}).status_code, 400)
        graded = self.client.patch(f"/api/admin/progress/{pending['id']}/score", headers=ah, json={"earned_points": 3})
        self.assertEqual(graded.status_code, 200)
        self.assertEqual(graded.get_json()["progress"]["earned_points"], 3)

    def test_new_mp_lessons_and_tests_keep_homework_access_and_teacher_assessment(self):
        with app.app_context():
            student=create_user('new-mp-homework','MP','test-password')
            other=create_user('new-mp-eo','EO','test-password',level='egzamin_osmoklasisty')
            admin=create_user('new-mp-admin','Admin','test-password',role='admin')
            sh,oh,ah=({'Authorization':'Bearer '+app_module.create_auth_token(user)} for user in (student,other,admin))
        for directory,stem,count,homework_count in [('lekcja_11','lekcja_11_nierownosci',24,12),('lekcja_12','lekcja_12_wartosc_bezwzgledna',25,11),('lekcja_13','lekcja_13_uklady_rownan',20,9)]:
            root='/api/course-assets/mp/'+directory+'/'
            self.assertEqual(self.client.get(root+stem+'.json').status_code,401)
            self.assertEqual(self.client.get(root+stem+'.json',headers=oh).status_code,403)
            homework=self.client.get(root+stem+'.json',headers=sh).get_json()
            self.assertEqual(len(homework),homework_count);self.assertTrue(all(task['coursePart']!='zadania' for task in homework))
            with self.client.get(root+stem+'.json',headers=ah) as response:self.assertEqual(len(response.get_json()),count)
            self.assertEqual(self.client.get(root+'1.webp',headers=sh).status_code,403)
            self.assertEqual(self.client.get(root+stem+'.pdf',headers=sh).status_code,403)
            with self.client.get(root+'zd1.webp',headers=sh) as response:self.assertEqual(response.status_code,200)
        for directory in ['test_lekcje_7_10','test_lekcje_7_10_b']:
            source=f'zadania/kurs/mp/{directory}/{directory}.json'
            tasks=self.client.get('/api/course-assets/'+source.removeprefix('zadania/kurs/'),headers=sh).get_json()
            self.assertEqual(len(tasks),10)
            task=tasks[6];body={'source_id':source,'task_id':source+':'+task['file'],'file':task['file'],
                'result':'good','earned_points':2,'max_points':2,'submitted_answer':'Wynik; rozwiązanie wysłane na Discordzie.'}
            response=self.client.post('/api/progress',headers=sh,json=body)
            self.assertEqual(response.status_code,201,response.get_json());pending=response.get_json()['progress']
            self.assertTrue(pending['teacher_review_pending']);self.assertIsNone(pending['earned_points'])
            graded=self.client.patch(f"/api/admin/progress/{pending['id']}/score",headers=ah,json={'earned_points':1})
            self.assertEqual(graded.status_code,200,graded.get_json());self.assertEqual(graded.get_json()['progress']['earned_points'],1)

    def test_solution_video_is_persisted_as_zero_without_a_wrong_answer(self):
        with app.app_context():
            student = create_user("video@example.test", "Video", "bezpieczne-haslo")
            other = create_user("video-other@example.test", "Other", "bezpieczne-haslo")
            headers = {"Authorization": "Bearer " + app_module.create_auth_token(student)}
            other_headers = {"Authorization": "Bearer " + app_module.create_auth_token(other)}
        source = "zadania/kurs/mp/lekcja_1/lekcja_1_potegi_i_pierwiastki.json"
        task = {"source_id":source, "file":"zd1.png", "task_id":source+":zd1.png",
                "result":"good", "earned_points":1, "max_points":1, "submitted_answer":"B", "duration_seconds":20}
        self.assertEqual(self.client.post("/api/progress", headers=headers, json=task).status_code, 201)
        self.client.post("/api/progress", headers=other_headers, json=task)
        watched = self.client.post("/api/progress", headers=headers, json={**task, "result":"video", "earned_points":99})
        self.assertEqual(watched.status_code, 201)
        self.assertEqual(watched.get_json()["progress"]["result"], "video")
        self.assertEqual(watched.get_json()["progress"]["earned_points"], 0)
        self.assertEqual(watched.get_json()["progress"]["max_points"], 1)
        late = self.client.post("/api/progress", headers=headers, json=task).get_json()["progress"]
        self.assertEqual(late["result"], "video")
        self.assertEqual(late["earned_points"], 0)
        history = self.client.get("/api/progress/me", headers=headers).get_json()["progress"]
        self.assertTrue(all(row["result"] == "video" and row["earned_points"] == 0 for row in history))
        self.assertEqual(len(history), 1)
        self.assertEqual(sum(row["duration_seconds"] for row in history), 20)
        self.assertEqual(history[0]["submitted_answer"], "B")
        unseen_task = {**task, "file":"zd2.png", "task_id":source+":zd2.png", "result":"video"}
        first_video = self.client.post("/api/progress", headers=headers, json=unseen_task).get_json()["progress"]
        self.assertEqual(first_video["result"], "video")
        self.assertEqual(first_video["earned_points"], 0)
        untouched = self.client.get("/api/progress/me", headers=other_headers).get_json()["progress"]
        self.assertEqual(untouched[0]["result"], "good")
        with app.app_context():
            init_auth_db()
            self.assertTrue(all(row["result"] == "video" for row in app_module.progress_for_user(student["id"])))
        invalid = {**task, "source_id":"zadania/mp/exam.json", "task_id":"zadania/mp/exam.json:zd1.png", "result":"video"}
        self.assertEqual(self.client.post("/api/progress", headers=headers, json=invalid).status_code, 400)

    def test_submitted_answers_are_saved_with_progress(self):
        with app.app_context():
            student = create_user("answer@example.test", "Answer", "bezpieczne-haslo")
            headers = {"Authorization": "Bearer " + app_module.create_auth_token(student)}
        source = "zadania/kurs/mp/lekcja_1/lekcja_1_potegi_i_pierwiastki.json"
        task = {"source_id":source, "file":"zd1.png", "task_id":source+":zd1.png", "result":"bad", "submitted_answer":"A"}
        response = self.client.post("/api/progress", headers=headers, json=task)
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.get_json()["progress"]["submitted_answer"], "A")
        saved = self.client.get("/api/progress/me", headers=headers).get_json()["progress"]
        self.assertEqual(saved[0]["submitted_answer"], "A")

    def test_teacher_graded_course_answer_waits_for_admin_score(self):
        with app.app_context():
            student = create_user(
                "teacher-review@example.test", "Uczeń", "bezpieczne-haslo",
                level="egzamin_osmoklasisty",
            )
            admin = create_user(
                "teacher-review-admin@example.test", "Admin", "bezpieczne-haslo",
                role="admin",
            )
            app_module.update_student(student["id"], {"full_course_access": True})
            student_headers = {"Authorization": "Bearer " + app_module.create_auth_token(student)}
            admin_headers = {"Authorization": "Bearer " + app_module.create_auth_token(admin)}

        source = "zadania/kurs/eo/lekcja_6/lekcja_6_wyrazenia_algebraiczne_i_rownania_2.json"
        task = {
            "source_id": source,
            "file": "13.png",
            "task_id": source + ":13.png",
            "result": "good",
            "earned_points": 3,
            "max_points": 3,
            "submitted_answer": (
                "Liczba razy: 2\n"
                "Uzasadnienie: Z własnych obliczeń otrzymałem ceny 15 zł i 30 zł, "
                "więc cena normalna była dwa razy wyższa.\n30 : 15 = 2."
            ),
        }
        saved = self.client.post("/api/progress", headers=student_headers, json=task)

        self.assertEqual(saved.status_code, 201)
        pending = saved.get_json()["progress"]
        self.assertEqual(pending["result"], "bad")
        self.assertIsNone(pending["earned_points"])
        self.assertEqual(pending["max_points"], 3)
        self.assertEqual(pending["submitted_answer"], task["submitted_answer"])
        self.assertIs(pending["teacher_review_pending"], True)

        endpoint = f"/api/admin/progress/{pending['id']}/score"
        self.assertEqual(
            self.client.patch(endpoint, headers=student_headers, json={"earned_points": 3}).status_code,
            403,
        )
        graded = self.client.patch(endpoint, headers=admin_headers, json={"earned_points": 2})
        self.assertEqual(graded.status_code, 200)
        graded_progress = graded.get_json()["progress"]
        self.assertEqual(graded_progress["result"], "medium")
        self.assertEqual(graded_progress["earned_points"], 2)
        self.assertEqual(graded_progress["submitted_answer"], task["submitted_answer"])
        self.assertIs(graded_progress["teacher_review_pending"], False)
        self.assertTrue(graded_progress["teacher_graded_at"])
        self.assertEqual(
            self.client.patch(endpoint, headers=admin_headers, json={"earned_points": 3}).status_code,
            200,
        )

    def test_teacher_homework_grading_notifications_and_reset(self):
        with app.app_context():
            student = create_user("proof@example.test", "Uczeń MP", "bezpieczne-haslo")
            other = create_user("proof-other@example.test", "Inny uczeń", "bezpieczne-haslo")
            admin = create_user("proof-admin@example.test", "Admin", "bezpieczne-haslo", role="admin")
            headers = lambda user: {"Authorization": "Bearer " + app_module.create_auth_token(user)}
            sh, oh, ah = headers(student), headers(other), headers(admin)
        source = "zadania/kurs/mp/lekcja_5/lekcja_5_zadania_dowodowe.json"
        task = {"source_id":source, "file":"zd1.png", "task_id":source + ":zd1.png",
                "result":"good", "earned_points":2, "max_points":999,
                "submitted_answer":"Rozwiązanie wysłane na Discordzie."}
        pending = self.client.post("/api/progress", headers=sh, json=task).get_json()["progress"]
        self.assertTrue(pending["teacher_review_pending"])
        self.assertIsNone(pending["earned_points"])
        self.assertEqual(pending["max_points"], 2)
        self.assertEqual(self.client.post("/api/progress", headers=sh, json=task).get_json()["progress"]["id"], pending["id"])
        endpoint = f"/api/admin/progress/{pending['id']}/score"
        for invalid in (-1, 3, 0.5, "abc", None):
            self.assertEqual(self.client.patch(endpoint, headers=ah, json={"earned_points":invalid}).status_code, 400)
        self.assertEqual(self.client.patch(endpoint, headers=sh, json={"earned_points":2}).status_code, 403)
        graded = self.client.patch(endpoint, headers=ah, json={"earned_points":2})
        self.assertEqual(graded.status_code, 200)
        self.assertEqual(graded.get_json()["progress"]["result"], "good")
        notices = self.client.get("/api/notifications/me", headers=sh).get_json()
        self.assertEqual(notices["unread_count"], 1)
        notice = notices["notifications"][0]
        self.assertIn("2/2 pkt", notice["message"])
        self.assertIn("Lekcja 5", notice["message"])
        self.assertEqual(self.client.get("/api/notifications/me", headers=oh).get_json()["notifications"], [])
        self.assertEqual(self.client.get("/api/notifications/me").status_code, 401)
        self.client.patch("/api/notifications/me/read", headers=oh, json={"through_id":notice["id"]})
        self.assertEqual(self.client.get("/api/notifications/me", headers=sh).get_json()["unread_count"], 1)
        read = self.client.patch("/api/notifications/me/read", headers=sh, json={"through_id":notice["id"]})
        self.assertEqual(read.get_json()["unread_count"], 0)
        self.assertTrue(read.get_json()["notifications"][0]["read_at"])
        self.client.patch(endpoint, headers=ah, json={"earned_points":2})
        self.assertEqual(len(self.client.get("/api/notifications/me", headers=sh).get_json()["notifications"]), 1)
        for score, result in ((1,"medium"), (0,"bad")):
            edited = self.client.patch(endpoint, headers=ah, json={"earned_points":score})
            self.assertEqual(edited.get_json()["progress"]["result"], result)
        repeated = self.client.post("/api/progress", headers=sh, json=task).get_json()["progress"]
        self.assertEqual(repeated["earned_points"], 0, "Student cannot overwrite the teacher's grade")
        self.client.post("/api/review-tasks", headers=sh, json=task)
        self.client.post("/api/progress", headers=oh, json=task)
        reset = self.client.delete(f"/api/admin/students/{student['id']}/progress", headers=ah,
                                  json={"source_id":source, "files":["zd1.png", "zd1.png"]})
        self.assertEqual(reset.status_code, 200)
        self.assertEqual(reset.get_json()["deleted"], {"progress":1, "review_tasks":1})
        self.assertEqual(self.client.get("/api/progress/me", headers=sh).get_json()["progress"], [])
        self.assertEqual(len(self.client.get("/api/progress/me", headers=oh).get_json()["progress"]), 1)
        notices = self.client.get("/api/notifications/me", headers=sh).get_json()
        self.assertEqual([item["kind"] for item in notices["notifications"]], ["reset"])
        resubmitted = self.client.post("/api/progress", headers=sh, json=task).get_json()["progress"]
        self.assertTrue(resubmitted["teacher_review_pending"])
        self.assertIsNone(resubmitted["earned_points"])
        self.assertEqual(self.client.patch(endpoint, headers=ah, json={"earned_points":2}).status_code, 404)
        closed = {**task, "file":"zp1.png", "task_id":source+":zp1.png"}
        closed_id = self.client.post("/api/progress", headers=sh, json=closed).get_json()["progress"]["id"]
        self.assertEqual(self.client.patch(f"/api/admin/progress/{closed_id}/score", headers=ah, json={"earned_points":1}).status_code, 400)
        watched = {**task, "file":"zd2.png", "task_id":source+":zd2.png", "result":"video"}
        video = self.client.post("/api/progress", headers=sh, json=watched).get_json()["progress"]
        video_endpoint = f"/api/admin/progress/{video['id']}/score"
        self.assertEqual(self.client.patch(video_endpoint, headers=ah, json={"earned_points":2}).status_code, 400)
        self.assertEqual(self.client.patch(video_endpoint, headers=ah, json={"earned_points":0}).get_json()["progress"]["result"], "video")
        direct_endpoint = f"/api/admin/students/{student['id']}/progress/score"
        direct_task = {"source_id":source, "file":"zd4.png", "earned_points":2}
        self.assertEqual(self.client.post(direct_endpoint, headers=sh, json=direct_task).status_code, 403)
        self.assertEqual(self.client.post(direct_endpoint, headers=ah, json={**direct_task, "earned_points":3}).status_code, 400)
        self.assertEqual(self.client.post(direct_endpoint, headers=ah, json={**direct_task, "file":"zp1.png"}).status_code, 400)
        direct = self.client.post(direct_endpoint, headers=ah, json=direct_task)
        self.assertEqual(direct.status_code, 200)
        self.assertEqual(direct.get_json()["progress"]["earned_points"], 2)
        self.assertFalse(direct.get_json()["progress"]["teacher_review_pending"])
        notifications = self.client.get("/api/notifications/me", headers=sh).get_json()["notifications"]
        self.assertEqual(notifications[0]["file"], "zd4.png")
        self.assertEqual(notifications[0]["kind"], "grade")
        self.assertGreater(notifications[0]["id"], notice["id"], "Notification IDs are not reused after reset")
        with app.app_context():
            init_auth_db()
            self.assertEqual(app_module.student_notifications(student["id"])["notifications"], notifications)

    def test_true_false_scoring_counts_each_statement_only_in_longer_tasks(self):
        with app.app_context():
            student = create_user("pf-score", "Uczeń EO", "test-password", level="egzamin_osmoklasisty")
            headers = {"Authorization": "Bearer " + app_module.create_auth_token(student)}
        source = "zadania/kurs/eo/lekcja_1/lekcja_1_odczytywanie_danych_i_procenty.json"
        for file, key in (("zd_3.png", "FPFF"), ("zd_5.2.png", "FF")):
            for correct in range(len(key) + 1):
                selected = [answer if index < correct else "F" if answer == "P" else "P" for index, answer in enumerate(key)]
                response = self.client.post("/api/progress", headers=headers, json={
                    "source_id": source, "file": file, "task_id": f"{source}:{file}",
                    "result": "good", "submitted_answer": ", ".join(selected),
                    "earned_points": 999, "max_points": 999,
                })
                self.assertEqual(response.status_code, 201)
                item = response.get_json()["progress"]
                earned = correct if len(key) > 2 else int(correct == 2)
                maximum = len(key) if len(key) > 2 else 1
                self.assertEqual(item["earned_points"], earned)
                self.assertEqual(item["max_points"], maximum)
                self.assertEqual(item["result"], "good" if earned == maximum else "medium" if earned else "bad")

    def test_true_false_scoring_rejects_incomplete_answers_preserves_hints_and_video(self):
        with app.app_context():
            student = create_user("pf-assistance", "Uczeń EO", "test-password", level="egzamin_osmoklasisty")
            headers = {"Authorization": "Bearer " + app_module.create_auth_token(student)}
        source = "zadania/kurs/eo/lekcja_1/lekcja_1_odczytywanie_danych_i_procenty.json"
        task = {"source_id": source, "file": "zd_3.png", "task_id": f"{source}:zd_3.png", "result": "good"}
        for answer in ("P", "FPF", "FPFFF", "ABCD", "F,P,?,F", ""):
            self.assertEqual(self.client.post("/api/progress", headers=headers,
                json={**task, "submitted_answer": answer}).status_code, 400)
        timed_out = self.client.post("/api/progress", headers=headers, json={**task, "result": "bad"})
        self.assertEqual(timed_out.status_code, 201)
        self.assertEqual(timed_out.get_json()["progress"]["earned_points"], 0)
        for flag in ("hint_used", "answer_shown"):
            response = self.client.post("/api/progress", headers=headers, json={**task, "submitted_answer": "FPFF", flag: True})
            self.assertEqual(response.get_json()["progress"]["earned_points"], 4)
            self.assertEqual(response.get_json()["progress"]["result"], "medium")
        watched = self.client.post("/api/progress", headers=headers, json={**task, "result": "video"})
        self.assertEqual(watched.get_json()["progress"]["earned_points"], 0)
        late = self.client.post("/api/progress", headers=headers, json={**task, "submitted_answer": "FPFF"})
        self.assertEqual(late.get_json()["progress"]["earned_points"], 0)
        self.assertEqual(late.get_json()["progress"]["result"], "video")

    def test_true_false_history_is_rescored_for_student_admin_and_parent_without_database_rewrite(self):
        source = "zadania/kurs/eo/lekcja_1/lekcja_1_odczytywanie_danych_i_procenty.json"
        with app.app_context():
            student = create_user("pf-history", "Uczeń EO", "test-password", level="egzamin_osmoklasisty")
            admin = create_user("pf-history-admin", "Admin", "test-password", role="admin")
            sh = {"Authorization": "Bearer " + app_module.create_auth_token(student)}
            ah = {"Authorization": "Bearer " + app_module.create_auth_token(admin)}
            _access, token = create_parent_access_token(student["id"])
            legacy = app_module.record_progress(student["id"], {"source_id": source, "file": "zd_3.png",
                "task_id": f"{source}:zd_3.png", "result": "bad", "submitted_answer": "F, P, P, P",
                "earned_points": 0, "max_points": 1})
        responses = [self.client.get("/api/progress/me", headers=sh),
            self.client.get(f"/api/admin/students/{student['id']}/progress", headers=ah),
            self.client.post("/api/parent/progress", json={"token": token})]
        for response in responses:
            self.assertEqual(response.status_code, 200)
            score = response.get_json()["progress"][0]
            self.assertEqual((score["earned_points"], score["max_points"], score["result"]), (2, 4, "medium"))
        with app.app_context():
            self.assertEqual(app_module.progress_by_id(legacy["id"])["earned_points"], 0)

    def test_true_false_history_loads_each_manifest_once_and_does_not_guess_missing_answers(self):
        source = "zadania/kurs/eo/example/tasks.json"
        task = {"file": "1.png", "type": "true_false", "answer": "PPFF", "maxPoints": 4}
        items = [{"source_id": source, "file": "1.png", "result": "bad", "submitted_answer": "P P P F"}] * 100
        unknown = {"source_id": source, "file": "1.png", "result": "bad", "earned_points": 0, "max_points": 1}
        with patch.object(app_module, "read_course_json", return_value=[task]) as read:
            scores = app_module.rescore_true_false_progress([*items, unknown])
            read.assert_called_once_with("eo/example/tasks.json")
        self.assertTrue(all(item["earned_points"] == 3 for item in scores[:-1]))
        self.assertEqual(scores[-1], unknown)
        for task in ({"type": "multi", "answer": ["P", "F"]}, {"type": "closed", "answer": "B"}):
            self.assertIsNone(app_module.true_false_progress_score(task, {"submitted_answer": "PF"}))

    def test_mp6_review_proofs_wait_for_teacher_grading(self):
        with app.app_context():
            student = create_user("mp6-review", "Uczeń MP", "test-password")
            admin = create_user("mp6-review-admin", "Admin", "test-password", role="admin")
            sh = {"Authorization": "Bearer " + app_module.create_auth_token(student)}
            ah = {"Authorization": "Bearer " + app_module.create_auth_token(admin)}
        source = "zadania/kurs/mp/lekcja_6/lekcja_6_procenty_i_lokaty.json"
        response = self.client.get("/api/course-assets/mp/lekcja_6/lekcja_6_procenty_i_lokaty.json", headers=sh)
        self.assertEqual(response.status_code, 200)
        tasks = {task["file"]: task for task in response.get_json()}
        for file in ("zp5.png", "zp6.png"):
            with self.subTest(file=file):
                self.assertTrue(tasks[file]["teacherGraded"])
                payload = {"source_id": source, "file": file, "task_id": f"{source}:{file}",
                           "result": "good", "earned_points": 2, "max_points": 999,
                           "submitted_answer": "Rozwiązanie wysłane na Discordzie."}
                response = self.client.post("/api/progress", headers=sh, json=payload)
                self.assertEqual(response.status_code, 201)
                pending = response.get_json()["progress"]
                self.assertTrue(pending["teacher_review_pending"])
                self.assertIsNone(pending["earned_points"])
                self.assertEqual(pending["max_points"], 2)
                endpoint = f"/api/admin/progress/{pending['id']}/score"
                self.assertEqual(self.client.patch(endpoint, headers=sh, json={"earned_points": 2}).status_code, 403)
                self.assertEqual(self.client.patch(endpoint, headers=ah, json={"earned_points": 3}).status_code, 400)
                for score, result in ((0, "bad"), (1, "medium"), (2, "good")):
                    response = self.client.patch(endpoint, headers=ah, json={"earned_points": score})
                    self.assertEqual(response.status_code, 200)
                    graded = response.get_json()["progress"]
                    self.assertEqual(graded["earned_points"], score)
                    self.assertEqual(graded["result"], result)
                    self.assertFalse(graded["teacher_review_pending"])
                    self.assertTrue(graded["teacher_graded_at"])
                notices = self.client.get("/api/notifications/me", headers=sh).get_json()["notifications"]
                self.assertEqual(notices[0]["file"], file)
                self.assertIn("2/2 pkt", notices[0]["message"])

    def test_mp_checkpoint_proofs_are_graded_only_by_the_teacher(self):
        with app.app_context():
            student = create_user("mp-checkpoint", "Uczeń MP", "test-password")
            admin = create_user("mp-checkpoint-admin", "Admin", "test-password", role="admin")
            sh = {"Authorization": "Bearer " + app_module.create_auth_token(student)}
            ah = {"Authorization": "Bearer " + app_module.create_auth_token(admin)}
        source = "zadania/kurs/mp/test_lekcje_1_6/test_lekcje_1_6.json"
        manifest = self.client.get("/api/course-assets/mp/test_lekcje_1_6/test_lekcje_1_6.json", headers=sh)
        self.assertEqual(manifest.status_code, 200)
        self.assertEqual([task["file"] for task in manifest.get_json() if task.get("teacherGraded")],
                         ["9.png", "10.png"])
        for file, answer in (("9.png", "Reszta z dzielenia: 4"), ("10.png", "Trzeci dzielnik pierwszy: 31")):
            with self.subTest(file=file):
                payload = {"source_id": source, "file": file, "task_id": f"{source}:{file}",
                           "result": "good", "earned_points": 2, "max_points": 999,
                           "submitted_answer": answer}
                response = self.client.post("/api/progress", headers=sh, json=payload)
                self.assertEqual(response.status_code, 201)
                pending = response.get_json()["progress"]
                self.assertTrue(pending["teacher_review_pending"])
                self.assertIsNone(pending["earned_points"])
                self.assertEqual(pending["max_points"], 2)
                self.assertEqual(pending["submitted_answer"], answer)
                endpoint = f"/api/admin/progress/{pending['id']}/score"
                self.assertEqual(self.client.patch(endpoint, headers=sh, json={"earned_points": 2}).status_code, 403)
                for invalid in (-1, 0.5, 3):
                    self.assertEqual(self.client.patch(endpoint, headers=ah, json={"earned_points": invalid}).status_code, 400)
                for points, result in ((0, "bad"), (1, "medium"), (2, "good")):
                    graded = self.client.patch(endpoint, headers=ah, json={"earned_points": points})
                    self.assertEqual(graded.status_code, 200)
                    item = graded.get_json()["progress"]
                    self.assertEqual(item["earned_points"], points)
                    self.assertEqual(item["result"], result)
                    self.assertFalse(item["teacher_review_pending"])
                repeated = self.client.post("/api/progress", headers=sh, json={**payload, "earned_points": 0})
                self.assertEqual(repeated.get_json()["progress"]["earned_points"], 2)
                notifications = self.client.get("/api/notifications/me", headers=sh).get_json()["notifications"]
                self.assertEqual(notifications[0]["file"], file)
                self.assertIn("2/2 pkt", notifications[0]["message"])

    def test_mp_checkpoint_unanswered_proofs_can_be_saved_at_timeout(self):
        with app.app_context():
            student = create_user("mp-checkpoint-timeout", "Uczeń MP", "test-password")
            sh = {"Authorization": "Bearer " + app_module.create_auth_token(student)}
        source = "zadania/kurs/mp/test_lekcje_1_6/test_lekcje_1_6.json"
        for file, submitted in (("9.png", ""), ("10.png", "Trzeci dzielnik pierwszy: ")):
            payload = {"source_id": source, "file": file, "task_id": f"{source}:{file}",
                       "result": "bad", "earned_points": 0, "max_points": 2, "submitted_answer": submitted}
            self.assertEqual(self.client.post("/api/progress", headers=sh,
                             json={**payload, "earned_points": 2}).status_code, 400)
            response = self.client.post("/api/progress", headers=sh, json=payload)
            self.assertEqual(response.status_code, 201)
            pending = response.get_json()["progress"]
            self.assertFalse(str(pending["submitted_answer"] or "").split(":", 1)[-1].strip())
            self.assertIsNone(pending["earned_points"])
            self.assertTrue(pending["teacher_review_pending"])
        homework = "zadania/kurs/mp/lekcja_5/lekcja_5_zadania_dowodowe.json"
        response = self.client.post("/api/progress", headers=sh, json={
            "source_id": homework, "file": "zd1.png", "task_id": f"{homework}:zd1.png",
            "result": "bad", "earned_points": 0, "submitted_answer": "",
        })
        self.assertEqual(response.status_code, 400, "Normal homework still requires a submission")

    def test_mp_checkpoint_former_automatic_scores_wait_for_teacher_review(self):
        source = "zadania/kurs/mp/test_lekcje_1_6/test_lekcje_1_6.json"
        with app.app_context():
            student = create_user("mp-checkpoint-legacy", "Uczeń MP", "test-password")
            admin = create_user("mp-checkpoint-legacy-admin", "Admin", "test-password", role="admin")
            sh = {"Authorization": "Bearer " + app_module.create_auth_token(student)}
            ah = {"Authorization": "Bearer " + app_module.create_auth_token(admin)}
            previous = app_module.record_progress(student["id"], {
                "source_id": source, "file": "9.png", "task_id": f"{source}:9.png",
                "level": "matura_podstawowa", "result": "good", "earned_points": 2,
                "max_points": 2, "submitted_answer": "Reszta z dzielenia: 4",
            })
        for endpoint, headers in (("/api/progress/me", sh),
                                  (f"/api/admin/students/{student['id']}/progress", ah)):
            progress = self.client.get(endpoint, headers=headers).get_json()["progress"][0]
            self.assertEqual(progress["id"], previous["id"])
            self.assertIsNone(progress["earned_points"])
            self.assertTrue(progress["teacher_review_pending"])
        with app.app_context():
            self.assertEqual(app_module.progress_by_id(previous["id"])["earned_points"], 2,
                             "Reading provisional scores must not rewrite existing records")
        endpoint = f"/api/admin/progress/{previous['id']}/score"
        graded = self.client.patch(endpoint, headers=ah, json={"earned_points": 1})
        self.assertEqual(graded.status_code, 200)
        progress = self.client.get("/api/progress/me", headers=sh).get_json()["progress"][0]
        self.assertEqual(progress["earned_points"], 1)
        self.assertFalse(progress["teacher_review_pending"])

    def test_mp6_review_proofs_can_be_graded_without_site_submission(self):
        with app.app_context():
            student = create_user("mp6-direct", "Uczeń MP", "test-password")
            admin = create_user("mp6-direct-admin", "Admin", "test-password", role="admin")
            sh = {"Authorization": "Bearer " + app_module.create_auth_token(student)}
            ah = {"Authorization": "Bearer " + app_module.create_auth_token(admin)}
        endpoint = f"/api/admin/students/{student['id']}/progress/score"
        source = "zadania/kurs/mp/lekcja_6/lekcja_6_procenty_i_lokaty.json"
        for file, points in (("zp5.png", 1), ("zp6.png", 2)):
            with self.subTest(file=file):
                payload = {"source_id": source, "file": file, "earned_points": points}
                self.assertEqual(self.client.post(endpoint, headers=sh, json=payload).status_code, 403)
                response = self.client.post(endpoint, headers=ah, json=payload)
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.get_json()["progress"]["earned_points"], points)
                self.assertEqual(response.get_json()["progress"]["max_points"], 2)
                self.assertFalse(response.get_json()["progress"]["teacher_review_pending"])
        progress = self.client.get("/api/progress/me", headers=sh).get_json()["progress"]
        self.assertEqual({item["file"] for item in progress}, {"zp5.png", "zp6.png"})
        notices = self.client.get("/api/notifications/me", headers=sh).get_json()["notifications"]
        self.assertEqual({notice["file"] for notice in notices}, {"zp5.png", "zp6.png"})

    def test_all_homework_assets_and_eo_grading_remain_accessible(self):
        root = app_module.COURSE_ASSET_ROOT
        tested = 0
        for directory, _dirs, files in os.walk(root):
            for filename in files:
                if not filename.endswith(".json"):
                    continue
                relative = os.path.relpath(os.path.join(directory, filename), root)
                tasks = app_module.read_course_json(relative)
                if not isinstance(tasks, list):
                    continue
                for task in tasks:
                    if not app_module.is_homework_task(task):
                        continue
                    for reference in app_module.homework_asset_references(task):
                        if not reference.endswith((".png", ".webp", ".jpg")):
                            continue
                        asset = os.path.join(os.path.dirname(relative), reference)
                        with self.subTest(asset=asset):
                            self.assertTrue(app_module.homework_asset_allowed(asset))
                        tested += 1
        self.assertGreater(tested, 190)
        with app.app_context():
            student = create_user("grading@example.test", "Grading", "bezpieczne-haslo", level="egzamin_osmoklasisty")
            headers = {"Authorization": "Bearer " + app_module.create_auth_token(student)}
        response = self.client.get("/api/course-assets/eo/odpowiedzi_kurs_eo.json", headers=headers)
        self.assertEqual(response.status_code, 200)
        items = response.get_json()["items"]
        self.assertGreater(len(items), 0)
        for item in items:
            self.assertTrue(app_module.is_homework_task(item))
        self.assertTrue(any(item["taskFile"] == "zd_1.png" for item in items))

    def test_parent_access_token_expires(self):
        with app.app_context():
            student = create_user(
                email="expired-parent@example.com",
                display_name="Uczeń",
                password="bezpieczne-haslo",
            )
            _access, token = create_parent_access_token(student["id"])

        with sqlite3.connect(TEST_DB) as connection:
            connection.execute(
                "UPDATE parent_access_tokens SET expires_at = '2000-01-01T00:00:00+00:00'"
            )
            connection.commit()

        response = self.client.post(
            "/api/parent/progress",
            json={"token": token},
        )

        self.assertEqual(response.status_code, 401)

    def test_parent_course_progress_and_images_are_limited_to_homework(self):
        with app.app_context():
            student = create_user(
                "parent-course-mp@example.test", "Uczeń MP", "bezpieczne-haslo",
                level="matura_podstawowa",
            )
            _access, token = create_parent_access_token(student["id"])
            headers = {"Authorization": "Bearer " + app_module.create_auth_token(student)}

        source = "zadania/kurs/mp/lekcja_1/lekcja_1_potegi_i_pierwiastki.json"
        task = {
            "source_id": source, "file": "zd1.png", "task_id": source + ":zd1.png",
            "result": "bad", "submitted_answer": "A", "course_part": "praca_domowa",
        }
        self.assertEqual(self.client.post("/api/progress", headers=headers, json=task).status_code, 201)
        self.assertEqual(self.client.post("/api/review-tasks", headers=headers, json=task).status_code, 201)

        data = self.client.post("/api/parent/progress", json={"token": token}).get_json()
        self.assertEqual(data["student"]["display_name"], "Uczeń MP")
        self.assertNotIn("id", data["student"])
        self.assertEqual(data["progress"][0]["submitted_answer"], "A")
        self.assertNotIn("duration_seconds", data["progress"][0])
        self.assertEqual(data["review_tasks"][0]["file"], "zd1.png")
        first = next(lesson for lesson in data["course_lessons"] if lesson["number"] == 1)
        self.assertEqual(first["source_id"], source)
        self.assertTrue(any(item["file"] == "zd1.png" for item in first["tasks"]))
        self.assertTrue(all(app_module.is_homework_task(item) for item in first["tasks"]))
        self.assertFalse(any(item["file"] == "1.png" for item in first["tasks"]))
        self.assertEqual(next(item for item in first["tasks"] if item["file"] == "zd1.png")["answer"], "C")
        self.assertNotIn("answer", next(item for item in first["tasks"] if item["file"] == "zd2.png"))

        base = "/api/parent/course-assets/mp/lekcja_1/"
        with self.client.post(base + "zd1.png", json={"token": token}) as valid:
            self.assertEqual(valid.status_code, 200)
            self.assertTrue(valid.mimetype.startswith("image/"))
            self.assertIn("no-store", valid.headers["Cache-Control"])
        self.assertEqual(self.client.post(base + "1.png", json={"token": token}).status_code, 403)
        self.assertEqual(self.client.post(base + "lekcja_1_potegi_i_pierwiastki.json", json={"token": token}).status_code, 403)
        self.assertEqual(self.client.post("/api/parent/course-assets/eo/lekcja_1/zd_1.png", json={"token": token}).status_code, 403)
        self.assertEqual(self.client.post(base + "zd1.png", json={"token": "wrong"}).status_code, 401)

    def test_admin_can_reveal_persisted_student_credentials(self):
        with app.app_context():
            create_user(
                email="admin-credentials@example.com",
                display_name="Administrator",
                password="bezpieczne-haslo",
                role="admin",
                level=None,
            )

        login = self.client.post(
            "/api/auth/login",
            json={
                "email": "admin-credentials@example.com",
                "password": "bezpieczne-haslo",
            },
        )
        headers = {"Authorization": f"Bearer {login.get_json()['token']}"}
        created = self.client.post(
            "/api/admin/students",
            headers=headers,
            json={
                "email": "credential-student@example.com",
                "display_name": "Uczeń z danymi",
                "level": "matura_podstawowa",
                "password": "TrwaleHaslo123",
            },
        )

        self.assertEqual(created.status_code, 201)
        created_data = created.get_json()
        student_id = created_data["student"]["id"]
        initial_parent_token = created_data["parent_access_token"]

        listed = self.client.get("/api/admin/students", headers=headers)
        listed_student = next(
            student
            for student in listed.get_json()["students"]
            if student["id"] == student_id
        )

        self.assertTrue(listed_student["has_stored_password"])
        self.assertTrue(listed_student["has_parent_access"])
        self.assertNotIn("password", listed_student)
        self.assertNotIn("parent_access_token", listed_student)

        credentials = self.client.get(
            f"/api/admin/students/{student_id}/credentials",
            headers=headers,
        )
        credential_data = credentials.get_json()

        self.assertEqual(credentials.status_code, 200)
        self.assertEqual(credential_data["password"], "TrwaleHaslo123")
        self.assertEqual(credential_data["parent_access_token"], initial_parent_token)
        self.assertNotIn("token_hash", credential_data["parent_access"])
        self.assertNotIn("token_ciphertext", credential_data["parent_access"])

        repeated_link = self.client.post(
            f"/api/admin/students/{student_id}/parent-access",
            headers=headers,
            json={},
        )

        self.assertEqual(repeated_link.status_code, 200)
        self.assertEqual(repeated_link.get_json()["parent_access_token"], initial_parent_token)

        with sqlite3.connect(TEST_DB) as connection:
            password_ciphertext, token_ciphertext = connection.execute(
                """
                SELECT u.password_ciphertext, p.token_ciphertext
                FROM users u
                JOIN parent_access_tokens p ON p.user_id = u.id
                WHERE u.id = ?
                """,
                (student_id,),
            ).fetchone()

        self.assertNotIn("TrwaleHaslo123", password_ciphertext)
        self.assertNotIn(initial_parent_token, token_ciphertext)

        anonymous_client = app.test_client()
        unauthorized = anonymous_client.get(f"/api/admin/students/{student_id}/credentials")

        self.assertEqual(unauthorized.status_code, 401)

        with app.app_context():
            stored = get_student_credentials(student_id)

        self.assertEqual(stored["password"], "TrwaleHaslo123")
        self.assertEqual(stored["parent_access_token"], initial_parent_token)

    def test_excluded_ip_does_not_write_analytics(self):
        response = self.client.post(
            "/api/analytics/pageview",
            json={
                "path": "/",
                "visitor_id": "excluded-visitor-0001",
                "session_id": "excluded-session-0001",
                "device_type": "desktop",
            },
            headers={
                "Origin": "https://deltasigma.pl",
                "User-Agent": "Mozilla/5.0",
                "X-Forwarded-For": "194.181.243.108",
            },
        )

        self.assertEqual(response.status_code, 204)

        with sqlite3.connect(TEST_DB) as connection:
            count = connection.execute(
                "SELECT SUM(page_views) FROM site_analytics_daily"
            ).fetchone()[0]

        self.assertIsNone(count)

    def test_analytics_reset_runs_only_once(self):
        with sqlite3.connect(TEST_DB) as connection:
            connection.execute(
                "DELETE FROM site_settings WHERE key = ?",
                (ANALYTICS_RESET_KEY,),
            )
            connection.execute(
                """
                INSERT INTO site_analytics_daily (
                    day, path, referrer_host, device_type, page_views
                ) VALUES ('2026-08-05', '/', '', 'desktop', 12)
                """
            )
            connection.commit()

        with app.app_context():
            init_auth_db()

        with sqlite3.connect(TEST_DB) as connection:
            first_count = connection.execute(
                "SELECT COUNT(*) FROM site_analytics_daily"
            ).fetchone()[0]
            reset_marker = connection.execute(
                "SELECT value FROM site_settings WHERE key = ?",
                (ANALYTICS_RESET_KEY,),
            ).fetchone()
            connection.execute(
                """
                INSERT INTO site_analytics_daily (
                    day, path, referrer_host, device_type, page_views
                ) VALUES ('2026-08-05', '/', '', 'desktop', 1)
                """
            )
            connection.commit()

        with app.app_context():
            init_auth_db()

        with sqlite3.connect(TEST_DB) as connection:
            second_count = connection.execute(
                "SELECT SUM(page_views) FROM site_analytics_daily"
            ).fetchone()[0]

        self.assertEqual(first_count, 0)
        self.assertIsNotNone(reset_marker)
        self.assertEqual(second_count, 1)


if __name__ == "__main__":
    unittest.main()
