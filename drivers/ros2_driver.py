from interfaces.robot_interface import RobotInterface, RobotStatus

class ROS2Driver(RobotInterface):
    """Future adapter; intentionally not a ROS 2 implementation yet."""
    def _todo(self): raise NotImplementedError('ROS 2 adapter is reserved for a future phase')
    def connect(self): self._todo()
    def disconnect(self): self._todo()
    def get_status(self) -> RobotStatus: self._todo()
    def move_home(self): self._todo()
    def open_gripper(self): self._todo()
    def close_gripper(self): self._todo()
    def stop(self): self._todo()
