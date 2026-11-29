import tempfile
import unittest
from pathlib import Path
import numpy as np
from frontend.fr5_kinematics import FR5Model, origin, rotation
import xml.etree.ElementTree as ET

class FKTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(); self.addCleanup(self.temp.cleanup)
        pkg = Path(self.temp.name); (pkg/'urdf').mkdir(); (pkg/'meshes').mkdir()
        (pkg/'meshes/test.STL').touch()
        root = ET.Element('robot', name='fairino5_v6_robot')
        names = ['base_link'] + [f'link{i}' for i in range(1,7)]
        for name in names:
            l=ET.SubElement(root,'link',name=name); v=ET.SubElement(l,'visual'); g=ET.SubElement(v,'geometry'); ET.SubElement(g,'mesh',filename='package://fairino_description/meshes/test.STL')
        for i in range(1,7):
            j=ET.SubElement(root,'joint',name=f'j{i}',type='revolute'); ET.SubElement(j,'parent',link=names[i-1]); ET.SubElement(j,'child',link=names[i]); ET.SubElement(j,'origin',xyz='1 0 0'); ET.SubElement(j,'axis',xyz='0 0 1')
        path=pkg/'urdf/model.urdf'; ET.ElementTree(root).write(path); self.model=FR5Model(path)
    def test_zero(self):
        np.testing.assert_allclose(self.model.transforms([0]*6)['link6'][:3,3],[6,0,0])
    def test_first_joint(self):
        np.testing.assert_allclose(self.model.transforms([90,0,0,0,0,0])['link6'][:3,3],[1,5,0],atol=1e-9)
    def test_sixth_joint(self):
        a=self.model.transforms([0]*6); b=self.model.transforms([0,0,0,0,0,90]); np.testing.assert_allclose(a['link5'],b['link5']); np.testing.assert_allclose(b['link6'][:3,:3],rotation([0,0,1],np.pi/2)[:3,:3]); np.testing.assert_allclose(a['link6'][:3,3],b['link6'][:3,3])
    def test_invalid(self):
        for q in ([0]*5,[0]*5+[float('nan')],None):
            with self.assertRaises(ValueError): self.model.transforms(q)
    def test_rpy(self):
        node=ET.fromstring('<origin xyz="1 2 3" rpy="0 0 1.5707963267948966"/>'); np.testing.assert_allclose(origin(node)@np.array([1,0,0,1]),[1,3,3,1],atol=1e-9)
    def test_visuals(self): self.assertEqual(len(self.model.visuals),7)
if __name__=='__main__': unittest.main()
