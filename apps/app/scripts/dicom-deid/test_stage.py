import io
import struct
import unittest
import zipfile

import numpy as np
from pydicom.dataset import Dataset, FileMetaDataset
from pydicom.uid import ExplicitVRLittleEndian, SecondaryCaptureImageStorage, UltrasoundImageStorage

from pixels import digest, masked, policy
from stage import rebuild, safe_zip_entry, verify


class ViewerExportTest(unittest.TestCase):
    def setUp(self):
        ds = Dataset()
        ds.file_meta = FileMetaDataset()
        ds.file_meta.TransferSyntaxUID = ExplicitVRLittleEndian
        ds.SOPClassUID = UltrasoundImageStorage
        ds.SeriesInstanceUID = "1.2.1"
        ds.StudyInstanceUID = "1.2.2"
        ds.SOPInstanceUID = "1.2.3"
        ds.PatientName = "Fixture^Person"
        ds.PatientID = "marker"
        ds.Modality = "US"
        ds.SeriesDescription = "marker"
        ds.Rows, ds.Columns = 768, 1024
        ds.BitsStored = ds.BitsAllocated = 8
        ds.HighBit = 7
        ds.PixelRepresentation = 0
        ds.SamplesPerPixel = 1
        ds.PhotometricInterpretation = "MONOCHROME2"
        ds.PixelData = bytes([17]) * ds.Rows * ds.Columns
        item = Dataset()
        item.PatientID = "marker"
        item.PhysicalDeltaX = 0.125
        item.add_new(0x00091012, "LO", "marker")
        ds.SequenceOfUltrasoundRegions = [item]
        ds.add_new(0x60003000, "OW", b"marker")
        ds.ContentSequence = [item]
        self.source = ds

    def test_mask_and_nested_calibration(self):
        ds = self.source
        out = rebuild(ds, policy(ds))
        expected = masked(ds.pixel_array)
        self.assertFalse(np.any(expected[:52]))
        self.assertTrue(np.all(expected[52:] == 17))
        self.assertEqual(out.SequenceOfUltrasoundRegions[0].PhysicalDeltaX, 0.125)
        self.assertNotEqual(ds.SeriesInstanceUID, out.SeriesInstanceUID)
        self.assertEqual(ds.PatientID, "marker")
        buffer = io.BytesIO()
        out.save_as(buffer, enforce_file_format=True)
        raw = buffer.getvalue()
        self.assertEqual(verify(raw, ds, "mask", [b"marker"], {digest(expected)}), 1)
        for mutated in (raw + b"MaRkEr", raw[:-1] + b"\x05"):
            with self.assertRaises(ValueError):
                verify(mutated, ds, "mask", [b"marker"], {digest(expected)})

    def test_zip64_only_allows_expected_offsets(self):
        item = zipfile.ZipInfo("dicoms/000001.dcm")
        item.header_offset = 0
        self.assertTrue(safe_zip_entry(item))
        item.extra = b"unexpected"
        self.assertFalse(safe_zip_entry(item))
        item.header_offset = zipfile.ZIP64_LIMIT + 1
        item.extra = struct.pack("<HHQ", 1, 8, item.header_offset)
        self.assertTrue(safe_zip_entry(item))
        item.header_offset += 1
        self.assertFalse(safe_zip_entry(item))
        item.header_offset -= 1
        item.comment = b"unexpected"
        self.assertFalse(safe_zip_entry(item))

    def test_exclusions_and_unknown_layout(self):
        ds = self.source
        ds.Rows = 555
        with self.assertRaises(ValueError):
            policy(ds)
        ds.SOPClassUID = SecondaryCaptureImageStorage
        ds.InstanceNumber = 10
        with self.assertRaises(ValueError):
            policy(ds)
        ds.Rows, ds.Columns = 1045, 1292
        self.assertEqual(policy(ds), "intake")
        ds.SeriesDescription = "Cover Image"
        self.assertEqual(policy(ds), "cover")
        ds.Modality = "SR"
        self.assertEqual(policy(ds), "document")
