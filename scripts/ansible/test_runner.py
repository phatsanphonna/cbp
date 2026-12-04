"""Run with: python3 -m unittest discover scripts/ansible"""

import json
import ssl
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import runner

HOST_ID = "00000000-0000-4000-8000-000000000001"


def target(host_name, endpoint="app.example.com:443"):
    return {"hostId": HOST_ID, "hostName": host_name, "endpoint": endpoint}


class ResolveTargetsTest(unittest.TestCase):
    def test_generates_a_host_from_cbp(self):
        resolved, missing = runner.resolve_targets({}, [target("10.0.0.5")])
        self.assertEqual(missing, [])
        self.assertEqual(
            resolved[0]["generated"],
            {
                "ansible_host": "10.0.0.5",
                "cbp_nginx_certificate": "/etc/cbp/tls/app.example.com/fullchain.pem",
                "cbp_nginx_key": "/etc/cbp/tls/app.example.com/privkey.pem",
            },
        )

    def test_other_ports_get_their_own_directory(self):
        resolved, _ = runner.resolve_targets({}, [target("10.0.0.5", "app.example.com:8443")])
        self.assertEqual(
            resolved[0]["generated"]["cbp_nginx_key"],
            "/etc/cbp/tls/app.example.com/8443/privkey.pem",
        )

    def test_inventory_entry_overrides(self):
        resolved, _ = runner.resolve_targets({"web": {"ansible_host": "10.0.0.5"}}, [target("10.0.0.5")])
        self.assertEqual(resolved[0]["inventoryHost"], "web")
        self.assertNotIn("generated", resolved[0])

    def test_rejects_unsafe_names(self):
        for bad in (
            target("{{ lookup('pipe', 'id') }}"),
            target("fe80::1%{{x}}"),
            target("-oProxyCommand=id"),
            target("10.0.0.5", "{{x}}:443"),
        ):
            with self.subTest(bad=bad):
                try:
                    resolved, _ = runner.resolve_targets({}, [bad])
                except ValueError:
                    continue
                self.assertEqual(resolved, [])

    def test_inventory_file_is_optional_but_must_parse(self):
        with tempfile.TemporaryDirectory() as directory:
            self.assertEqual(runner.load_inventory(None), {})
            inventory = Path(directory) / "inventory.yml"
            self.assertEqual(runner.load_inventory(inventory), {})
            inventory.write_text("all: [broken", encoding="utf-8")
            with self.assertRaises(Exception):
                runner.load_inventory(inventory)

    def test_web_pin_is_private_to_each_job(self):
        job = {"fullchain": ssl.DER_cert_to_PEM_cert(b"test"), "privateKey": "key",
               "sshHostKey": "ssh-ed25519 AAAA"}
        files = []
        def inspect(inventory, alias, variables_file, environment, *_):
            variables = json.loads(variables_file.read_text())
            known_hosts = variables_file.parent / "known_hosts"
            files.append(known_hosts)
            self.assertEqual(known_hosts.read_text(), "* ssh-ed25519 AAAA\n")
            args = variables["ansible_ssh_args"]
            self.assertIn(f"UserKnownHostsFile={known_hosts}", args)
            self.assertIn("GlobalKnownHostsFile=none", args)
            self.assertIn("ControlPath=none", args)
            self.assertIn("StrictHostKeyChecking=yes", args)
            return True

        with mock.patch.object(runner, "run_playbook", inspect):
            self.assertTrue(runner.deploy(None, "cbp_x", "example.test:443", job, print, print,
                                          {"ansible_host": "example.test"})[0])
        self.assertFalse(files[0].exists())
        job["sshHostKey"] += "\n* ssh-ed25519 AAAA"
        with self.assertRaises(ValueError):
            runner.deploy(None, "cbp_x", "example.test:443", job, print, print)

    def test_deploy_gives_ansible_the_generated_host(self):
        generated = runner.generate_variables("10.0.0.5", "app.example.com", 443)
        seen = {}

        def fake_playbook(inventory, alias, variables_file, environment, *_):
            variables = json.loads(variables_file.read_text())
            self.assertEqual(variables["ansible_ssh_common_args"], "-o StrictHostKeyChecking=yes")
            self.assertEqual(environment["ANSIBLE_HOST_KEY_CHECKING"], "True")
            seen.update(runner.load_inventory(inventory)[alias])
            return True

        job = {"fullchain": ssl.DER_cert_to_PEM_cert(b"test"), "privateKey": "key"}
        with mock.patch.object(runner, "run_playbook", fake_playbook):
            succeeded, _ = runner.deploy(
                Path("/missing.yml"), "cbp_x", "app.example.com:443", job, print, print, generated
            )
        self.assertTrue(succeeded)
        self.assertEqual(seen, generated)


if __name__ == "__main__":
    unittest.main()
